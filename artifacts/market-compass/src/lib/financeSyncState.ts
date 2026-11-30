/** Initial enrollment comparison and durable-send state transitions.
 * No implicit enrollment, automatic merge, disk writes or credentials.
 * Integrating caller must commit each returned state in the encrypted vault
 * before network transmission or removing a queued operation. */
import {outboxStatus,type FinanceWorkspace} from './financeOutbox.ts';
import {prepareFinanceMutation,type FinanceSnapshot,type PreparedFinanceMutation,type SyncReceipt} from './financeSyncClient.ts';
import {previewFinanceReconciliation} from './financeReconciliationPreview.ts';
type Identified={id:string};
function canonical(value:unknown):unknown{
 if(Array.isArray(value))return value.map(canonical);
 if(value!==null&&typeof value==='object')return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)]));
 return value;
}
const eq=(a:unknown,b:unknown)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
function compare<T extends Identified>(local:T[],remote:T[]){
 const indexed=(items:T[])=>{
  const result=new Map<string,T>();
  for(const item of items){if(!item.id||result.has(item.id))throw Error('Duplicate record ID requires reconciliation.');result.set(item.id,item);}
  return result;
 };
 const a=indexed(local),b=indexed(remote);
 let matched=0,localOnly=0,remoteOnly=0,conflicts=0;
 for(const [id,item] of a){if(!b.has(id))localOnly++;else if(eq(item,b.get(id)))matched++;else conflicts++;}
 for(const id of b.keys())if(!a.has(id))remoteOnly++;
 return {matched,localOnly,remoteOnly,conflicts};
}
export function enrollmentComparison(local:FinanceWorkspace,remote:FinanceSnapshot){
 const ledger=compare(local.expenseEntries,remote.rows),accounts=compare(local.accounts,remote.accounts);
 const journal=outboxStatus(local.financeOutbox);
 const identical=[ledger,accounts].every(x=>!x.localOnly&&!x.remoteOnly&&!x.conflicts);
 return {ledger,accounts,pending:journal.pending,requiresReview:!identical||journal.pending>0||journal.needsReconciliation||local.currency!=='ZAR'};
}
export type FinanceSyncState={version:1;authorityId:string;revision:number;prepared:PreparedFinanceMutation|null};
export type SyncWorkspace=FinanceWorkspace & {financeSync?:FinanceSyncState};
/** Only an explicitly reviewed, identical baseline with no pending edits is
 * eligible. Non-identical histories must use a future reconciliation workflow. */
export function enrollMatchingBaseline<T extends SyncWorkspace>(local:T,remote:FinanceSnapshot,approved:boolean):T{
 if(!approved||local.financeSync||enrollmentComparison(local,remote).requiresReview||previewFinanceReconciliation(local,remote).requiresResolution||
 !/^[a-f0-9]{32}$/.test(remote.authorityId)||!Number.isSafeInteger(remote.revision)||remote.revision<0)throw Error('Initial reconciliation required.');
 return {...local,financeSync:{version:1,authorityId:remote.authorityId,revision:remote.revision,prepared:null}};
}
export function prepareNextFinanceSend<T extends SyncWorkspace>(local:T):T{
 const sync=local.financeSync,journal=local.financeOutbox;
 if(!sync||sync.version!==1||!journal||outboxStatus(journal).needsReconciliation)throw Error('Finance reconciliation required.');
 const next=prepareFinanceMutation(journal,sync.authorityId,sync.revision);
 if(sync.prepared){
  if(!next||!eq(next,sync.prepared))throw Error('Persisted operation no longer matches queue.');
  return local;
 }
 return next?{...local,financeSync:{...sync,prepared:next}}:local;
}
/** Remove only the head whose persisted exact body produced a verified receipt.
 * Retain later edits and the entire local ledger. Caller saves this state before
 * considering acknowledgement durable. */
export function acceptFinanceReceipt<T extends SyncWorkspace>(local:T,receipt:SyncReceipt):T{
 const sync=local.financeSync,journal=local.financeOutbox;
 if(!sync||!sync.prepared||!journal||outboxStatus(journal).needsReconciliation)throw Error('Missing persisted finance operation.');
 const expected=prepareFinanceMutation(journal,sync.authorityId,sync.revision);
 const op=sync.prepared;
 const count=journal.changes[0]?.ledger.length+journal.changes[0]?.accounts.length;
 if(!expected||!eq(expected,op)||receipt.authorityId!==sync.authorityId||receipt.operationId!==op.operationId||
 receipt.revision!==sync.revision+1||receipt.count!==count||!['committed','replayed'].includes(receipt.status))throw Error('Unverified finance acknowledgement.');
 return {...local,financeOutbox:{...journal,changes:journal.changes.slice(1)},financeSync:{...sync,revision:receipt.revision,prepared:null}};
}
