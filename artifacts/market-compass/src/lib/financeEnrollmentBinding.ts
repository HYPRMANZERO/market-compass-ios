/** Read-only compatibility check for owner-local migration evidence.
 * Evidence is NOT authenticated by this module; passing the check cannot
 * authorize enrollment, replacing financial records, or clearing an outbox.
 * The caller must later verify authenticated server evidence, recheck the
 * revision and atomically compare-and-swap the original encrypted vault.
 * No network, persistent writes, secrets in results or background tasks.
 */
import {decryptWorkspace,readVault,sameVaultRecord,validateRecord,type EncryptedRecord} from './localVault.ts';
import {outboxStatus} from './financeOutbox.ts';
import type {SyncWorkspace} from './financeSyncState.ts';
import type {FinanceSnapshot} from './financeSyncClient.ts';

export type FinanceEnrollmentEvidence={
 schema:'finance-enrollment-evidence-v1';authorityId:string;revision:0;sourceDigest:string;
 journalDigest:string;pending:number;reviewDigest:string;baselineDigest:string;rowCount:number;accountCount:number;
};
const HASH=/^[a-f0-9]{64}$/;
const ID=/^[a-f0-9]{32}$/;
const fail=()=>{throw Error('Enrollment evidence changed or requires review. Keep all pending changes.');};
const sha=async(value:unknown)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value))))).map(x=>x.toString(16).padStart(2,'0')).join('');
const count=(value:unknown,max:number)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=max;
function validateEvidence(value:FinanceEnrollmentEvidence){
 if(!value||Object.keys(value).sort().join(',')!=='accountCount,authorityId,baselineDigest,journalDigest,pending,reviewDigest,revision,rowCount,schema,sourceDigest'||
 value.schema!=='finance-enrollment-evidence-v1'||typeof value.authorityId!=='string'||!ID.test(value.authorityId)||value.revision!==0||
 ![value.sourceDigest,value.journalDigest,value.reviewDigest,value.baselineDigest].every(x=>typeof x==='string'&&HASH.test(x))||
 !count(value.pending,1000)||value.pending<1||!count(value.rowCount,10000)||!count(value.accountCount,200))fail();
}
const ROW_KEYS=['id','date','recordedAt','kind','category','description','paidVia','amount','currency','debtAccountId','accountLabel','remainingBalance','note'];
const ACCOUNT_KEYS=['id','name','balance','apr','minimumPayment'];
function orderedRecords<T extends {id:string}>(records:T[],keys:string[],required:number,max:number){
 if(!Array.isArray(records)||records.length>max)fail();
 const seen=new Set<string>();
 const result=records.map(item=>{
  if(!item||typeof item!=='object'||typeof item.id!=='string'||!item.id||seen.has(item.id)||
  Object.keys(item).some(k=>!keys.includes(k))||keys.slice(0,required).some(k=>!Object.prototype.hasOwnProperty.call(item,k)))fail();
  seen.add(item.id);
  const fields=item as Record<string,unknown>;
  return Object.fromEntries(keys.filter(k=>fields[k]!==undefined).map(k=>[k,fields[k]]));
 });
 return result.sort((a,b)=>String(a.id)<String(b.id)?-1:String(a.id)>String(b.id)?1:0);
}
/** Matches backend initial-finance-baseline-v1 serialization for an already
 * validated transport snapshot. Record ordering is canonical; unexpected
 * fields fail closed instead of being silently omitted. */
export async function enrollmentBaselineDigest(snapshot:FinanceSnapshot){
 if(!snapshot||typeof snapshot.authorityId!=='string'||!ID.test(snapshot.authorityId)||snapshot.revision!==0)fail();
 const state={revision:0,rows:orderedRecords(snapshot.rows,ROW_KEYS,9,10000),accounts:orderedRecords(snapshot.accounts,ACCOUNT_KEYS,5,200),receipts:[]};
 return sha({schema:'initial-finance-baseline-v1',authorityId:snapshot.authorityId,state});
}
export async function checkEnrollmentVaultBinding({evidence,snapshot,password,isActive,read=readVault}:{
 evidence:FinanceEnrollmentEvidence;snapshot:FinanceSnapshot;password:string;isActive:()=>boolean;
 read?:()=>Promise<EncryptedRecord|null>;
}):Promise<{status:'matched-read-only';sourceDigest:string;baselineDigest:string;pending:number}>{
 const active=()=>{if(!isActive())fail();};
 active();validateEvidence(evidence);
 if(snapshot.authorityId!==evidence.authorityId||snapshot.revision!==0||snapshot.rows.length!==evidence.rowCount||snapshot.accounts.length!==evidence.accountCount)fail();
 const original=await read();
 active();if(!original)throw Error('Encrypted workspace unavailable.');
 validateRecord(original);
 const expectedKeys=['version','kdf','iterations','cipher','compression','salt','iv','ciphertext','updatedAt',...(original.version===2?['originalBytes','packedBytes']:[])].sort().join(',');
 if(Object.keys(original).sort().join(',')!==expectedKeys)fail();
 // The export format writes exactly JSON.stringify(record). Any new save,
 // re-encryption or reformatted source file requires a new owner review.
 const sourceDigest=await sha(original);
 if(sourceDigest!==evidence.sourceDigest)fail();
 const local=await decryptWorkspace<SyncWorkspace>(original,password);
 active();
 const journal=outboxStatus(local.financeOutbox);
 if(local.financeSync!=null||local.currency!=='ZAR'||!journal.valid||journal.needsReconciliation||journal.pending!==evidence.pending)fail();
 const baselineDigest=await enrollmentBaselineDigest(snapshot);
 if(baselineDigest!==evidence.baselineDigest)fail();
 active();const latest=await read();active();
 if(!latest||!sameVaultRecord(original,latest)||Object.keys(original).join(',')!==Object.keys(latest).join(','))fail();
 return {status:'matched-read-only',sourceDigest,baselineDigest,pending:journal.pending};
}
