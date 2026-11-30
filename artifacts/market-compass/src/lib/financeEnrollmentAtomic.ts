/** Candidate only: matching-baseline enrollment with an encrypted recovery
 * copy and a single atomic save. Must run under exclusive app writer/session
 * coordination before activation. No automatic merge of different histories.
 */
import {decryptWorkspace,encryptWorkspace,readVault,sameVaultRecord,commitEnrollmentVault,type EncryptedRecord} from './localVault.ts';
import {emptyFinanceOutbox} from './financeOutbox.ts';
import {checkSignedEnrollmentBinding} from './financeEnrollmentHandoff.ts';
import {enrollmentBaselineDigest} from './financeEnrollmentBinding.ts';
import {createFinanceSyncClient,type FinanceSnapshot} from './financeSyncClient.ts';
import type {SyncWorkspace} from './financeSyncState.ts';

type Client=Pick<ReturnType<typeof createFinanceSyncClient>,'status'|'pull'>;
type Storage={read:()=>Promise<EncryptedRecord|null>;commit:(expected:EncryptedRecord,next:EncryptedRecord,isActive:()=>boolean)=>Promise<boolean>};
const defaultStorage:Storage={read:readVault,commit:commitEnrollmentVault};
type SignedOptions=Parameters<typeof checkSignedEnrollmentBinding>[0];
const fail=()=>{throw Error('Enrollment requires fresh review; original pending changes must be preserved.');};
export async function commitReviewedMatchingEnrollment({
 approved,envelope,trustedSpki,trustedFingerprint,credential,password,isActive,client,storage=defaultStorage,clock=Date.now
}:Omit<SignedOptions,'snapshot'|'read'> & {approved:boolean;client:Client;storage?:Storage}){
 if(approved!==true||!isActive())fail();
 // Freeze the signed text and pin the exact original record before any await
 // that could expose a different saved state to the subsequent transition.
 const signed={payload:envelope.payload,signature:envelope.signature};
 const original=await storage.read();
 if(!original||!isActive())throw Error('Encrypted workspace unavailable.');
 const stableRead=async()=>{const current=await storage.read();if(!sameVaultRecord(original,current))fail();return current;};
 const status=await client.status();
 if(status.revision!==0||!isActive())fail();
 const snapshot=await client.pull(status);
 const verified=await checkSignedEnrollmentBinding({envelope:signed,trustedSpki,trustedFingerprint,credential,snapshot,password,isActive,read:stableRead,clock});
 const payload=JSON.parse(signed.payload);
 const active=()=>{const now=clock();return isActive()&&Number.isSafeInteger(now)&&now>=payload.issuedAt&&now<payload.expiresAt;};
 if(!active())fail();
 const local=await decryptWorkspace<SyncWorkspace & {currencyReviewRequired?:boolean}>(original,password);
 const localSnapshot:FinanceSnapshot={authorityId:snapshot.authorityId,revision:0,rows:local.expenseEntries,accounts:local.accounts};
 if(local.currencyReviewRequired===true||await enrollmentBaselineDigest(localSnapshot)!==verified.baselineDigest)fail();
 // Only the reviewed journal is retired. All other saved workspace fields,
 // including dependent document links and personal tasks, remain unchanged.
 const next={...local,financeOutbox:emptyFinanceOutbox(),financeSync:{version:1,authorityId:snapshot.authorityId,revision:0,prepared:null}};
 const encrypted=await encryptWorkspace(next,password);
 if(!active())fail();
 const latest=await client.status();
 if(latest.authorityId!==status.authorityId||latest.revision!==0||latest.rowCount!==status.rowCount||latest.accountCount!==status.accountCount||!active())fail();
 await stableRead();
 if(!active()||!await storage.commit(original,encrypted,active))fail();
 // Local commit may succeed just as the authority advances. Revision zero is
 // retained; subsequent sync must detect any revision conflict, never guess.
 return {status:'enrolled' as const,revision:0,retired:verified.pending};
}
