/** Explicit owner review for remote deletions. Never called by automatic sync.
 * Archive the prior complete financial baseline in the encrypted workspace,
 * in the same coordinated save as the approved replacement. No automatic
 * purge, no external storage, no document edits or inference of source links.
 */
import {outboxStatus,type SyncAccount} from './financeOutbox.ts';
import type {SyncWorkspace} from './financeSyncState.ts';
import type {ExpenseEntry} from './monthlyExpenses.ts';
import type {FinanceSnapshot,createFinanceSyncClient} from './financeSyncClient.ts';
export type FinanceDeletionRecovery={schema:'finance-deletion-recovery-v1';reviewDigest:string;authorityId:string;fromRevision:number;toRevision:number;rows:ExpenseEntry[];accounts:SyncAccount[]};
type Workspace=SyncWorkspace & {currencyReviewRequired?:boolean;localFinanceDocuments?:unknown[];financeDeletionRecovery?:FinanceDeletionRecovery[]};
const fail=()=>{throw Error('Remote deletion requires fresh review. Local records preserved.');};
const MAX_ARCHIVES=10,MAX_ARCHIVE_BYTES=8*1024*1024;
const bytes=(value:unknown)=>new TextEncoder().encode(JSON.stringify(value));
const sha=async(value:unknown)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes(value)))).map(v=>v.toString(16).padStart(2,'0')).join('');
function index<T extends {id:string}>(records:T[],max:number){
 if(!Array.isArray(records)||records.length>max)fail();
 const map=new Map<string,T>();
 for(const item of records){if(!item||typeof item.id!=='string'||!item.id||map.has(item.id))fail();map.set(item.id,item);}
 return map;
}
function clean(local:Workspace,remote:FinanceSnapshot){
 const s=local.financeSync,j=outboxStatus(local.financeOutbox);
 if(!s||s.version!==1||! /^[a-f0-9]{32}$/.test(s.authorityId)||!Number.isSafeInteger(s.revision)||s.revision<0||s.prepared!==null||
 !j.valid||j.pending||j.needsReconciliation||local.currency!=='ZAR'||local.currencyReviewRequired||
 remote.authorityId!==s.authorityId||!Number.isSafeInteger(remote.revision)||remote.revision<=s.revision)throw Error('Remote deletion requires fresh review. Local records preserved.');
 return s;
}
export async function previewRemoteDeletion(local:Workspace,remote:FinanceSnapshot){
 const sync=clean(local,remote);
 const oldRows=index(local.expenseEntries,10000),oldAccounts=index(local.accounts,200),rows=index(remote.rows,10000),accounts=index(remote.accounts,200);
 const removedRows=[...oldRows.values()].filter(x=>!rows.has(x.id));
 const removedAccounts=[...oldAccounts.values()].filter(x=>!accounts.has(x.id));
 if(!removedRows.length&&!removedAccounts.length)fail();
 const removedAccountIds=new Set(removedAccounts.map(x=>x.id));
 const formerlyLinkedRows=[...oldRows.values()].filter(x=>x.debtAccountId!==undefined&&removedAccountIds.has(x.debtAccountId));
 const orphanRows=[...rows.values()].filter(x=>x.debtAccountId!==undefined&&!accounts.has(x.debtAccountId));
 if(remote.rows.some(x=>x.currency!=='ZAR'))fail();
 const documents=local.localFinanceDocuments??[];
 if(!Array.isArray(documents)||documents.length>100)fail();
 // Existing summaries are not proven foreign-key links. Flag every saved
 // document for owner review rather than guessing a match from labels.
 const reviewDigest=await sha({schema:'finance-deletion-review-v1',local,remote});
 const archive:FinanceDeletionRecovery={schema:'finance-deletion-recovery-v1',reviewDigest,authorityId:sync.authorityId,fromRevision:sync.revision,toRevision:remote.revision,rows:local.expenseEntries,accounts:local.accounts};
 const prior=local.financeDeletionRecovery??[];
 if(!Array.isArray(prior)||prior.length>MAX_ARCHIVES||prior.some(a=>!a||a.schema!=='finance-deletion-recovery-v1'||!Array.isArray(a.rows)||!Array.isArray(a.accounts)))fail();
 const capacity=prior.length<MAX_ARCHIVES&&bytes([...prior,archive]).byteLength<=MAX_ARCHIVE_BYTES;
 return {reviewDigest,removedRows,removedAccounts,formerlyLinkedRows,orphanRows,documentReviewCount:documents.length,capacity,canApprove:capacity&&!orphanRows.length,archive};
}
/** Exact approval includes every local field and remote record; changed
 * approvals must be recomputed. The caller must retain encrypted exports.
 */
export async function prepareReviewedDeletion<T extends Workspace>(local:T,remote:FinanceSnapshot,approval:{reviewDigest:string;documentsReviewed:boolean}):Promise<T>{
 const review=await previewRemoteDeletion(local,remote);
 if(!review.canApprove||approval?.reviewDigest!==review.reviewDigest||(review.documentReviewCount>0&&approval.documentsReviewed!==true))fail();
 // Keep old rows/accounts for recovery only. They must never enter the live
 // financial ledger, AI context or outgoing journal.
 const ordered=<R extends {id:string}>(before:R[],after:R[])=>{
  const map=new Map(after.map(x=>[x.id,x]));const result:R[]=[];
  for(const x of before){const next=map.get(x.id);if(next){result.push(next);map.delete(x.id);}}
  return [...result,...map.values()];
 };
 return {...local,expenseEntries:ordered(local.expenseEntries,remote.rows),accounts:ordered(local.accounts,remote.accounts),
 financeDeletionRecovery:[...(local.financeDeletionRecovery??[]),review.archive],
 financeSync:{...local.financeSync!,revision:remote.revision}};
}
type Client=Pick<ReturnType<typeof createFinanceSyncClient>,'status'|'pull'>;
export async function runReviewedDeletion<T extends Workspace>({current,verifySaved,commit,isActive,client,approval}:{
 current:()=>T;verifySaved:(expected:T)=>Promise<void>;commit:(expected:T,next:T)=>Promise<void>;isActive:()=>boolean;client:Client;
 approval:{reviewDigest:string;documentsReviewed:boolean};
}){
 const original=current(),stable=()=>{if(!isActive()||current()!==original)fail();};
 stable();await verifySaved(original);stable();
 const status=await client.status();stable();
 const remote=await client.pull(status);stable();
 if(remote.authorityId!==status.authorityId||remote.revision!==status.revision||remote.rows.length!==status.rowCount||remote.accounts.length!==status.accountCount)fail();
 const next=await prepareReviewedDeletion(original,remote,approval);stable();
 const latest=await client.status();stable();
 if(latest.authorityId!==status.authorityId||latest.revision!==status.revision||latest.rowCount!==status.rowCount||latest.accountCount!==status.accountCount)fail();
 await verifySaved(original);stable();await commit(original,next);
 return {status:'reviewed-deletion-saved' as const,revision:remote.revision};
}
