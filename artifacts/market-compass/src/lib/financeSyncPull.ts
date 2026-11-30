/** Revision-pinned receive step, intended for the existing exclusive app
 * save coordinator. No scheduler or live activation. Never overwrite a
 * pending outbox or prepared operation. Remote deletions need a separate
 * dependency-aware review because local documents can reference records.
 */
import {outboxStatus} from './financeOutbox.ts';
import type {SyncWorkspace} from './financeSyncState.ts';
import type {createFinanceSyncClient,FinanceSnapshot} from './financeSyncClient.ts';

type Client=Pick<ReturnType<typeof createFinanceSyncClient>,'status'|'pull'>;
type Eligible=SyncWorkspace & {currencyReviewRequired?:boolean};
const fail=()=>{throw Error('Finance refresh requires reconciliation; local records preserved.');};
function clean(local:Eligible){
 const sync=local.financeSync,journal=outboxStatus(local.financeOutbox);
 if(!sync||sync.version!==1||!/^[a-f0-9]{32}$/.test(sync.authorityId)||!Number.isSafeInteger(sync.revision)||sync.revision<0||
 sync.prepared!==null||local.currency!=='ZAR'||local.currencyReviewRequired||!journal.valid||journal.needsReconciliation||journal.pending)throw Error('Pending finance changes or enrollment require review before refresh.');
 return sync;
}
function retainOrder<T extends {id:string}>(local:T[],remote:T[],max:number):T[]{
 if(!Array.isArray(local)||!Array.isArray(remote)||local.length>max||remote.length>max)fail();
 const incoming=new Map<string,T>();
 for(const item of remote){if(!item||typeof item.id!=='string'||!item.id||incoming.has(item.id))fail();incoming.set(item.id,item);}
 const used=new Set<string>(),merged:T[]=[];
 for(const item of local){
  if(!item||typeof item.id!=='string'||!item.id||used.has(item.id))fail();
  const replacement=incoming.get(item.id);
  if(!replacement)throw Error('Remote deletion requires dependency review. Local records preserved.');
  used.add(item.id);merged.push(replacement);
 }
 for(const item of remote)if(!used.has(item.id))merged.push(item);
 return merged;
}
/** Pure transition for a complete, authenticated transport snapshot. */
export function prepareFinanceRefresh<T extends Eligible>(local:T,snapshot:FinanceSnapshot):T{
 const sync=clean(local);
 if(snapshot.authorityId!==sync.authorityId||!Number.isSafeInteger(snapshot.revision)||snapshot.revision<=sync.revision)fail();
 const expenseEntries=retainOrder(local.expenseEntries,snapshot.rows,10000),accounts=retainOrder(local.accounts,snapshot.accounts,200);
 const ids=new Set(accounts.map(a=>a.id));
 if(expenseEntries.some(row=>row.currency!=='ZAR'||(row.debtAccountId!==undefined&&!ids.has(row.debtAccountId))))fail();
 // Do not call captureFinanceChange: a server-origin change is not a new
 // local mutation. Preserve the journal and every non-ledger field.
 return {...local,expenseEntries,accounts,financeSync:{...sync,revision:snapshot.revision}};
}
export async function runFinanceRefresh<T extends Eligible>({current,verifySaved,commit,isActive,client}:{
 current:()=>T;verifySaved:(expected:T)=>Promise<void>;commit:(expected:T,next:T)=>Promise<void>;isActive:()=>boolean;client:Client;
}):Promise<{status:'unchanged'|'refreshed';revision:number}>{
 const original=current(),sync=clean(original);
 const stable=()=>{if(!isActive()||current()!==original)fail();};
 stable();await verifySaved(original);stable();
 const status=await client.status();stable();
 if(status.authorityId!==sync.authorityId||!Number.isSafeInteger(status.revision)||status.revision<sync.revision)fail();
 if(status.revision===sync.revision){
  if(status.rowCount!==original.expenseEntries.length||status.accountCount!==original.accounts.length)fail();
  return {status:'unchanged',revision:sync.revision};
 }
 const snapshot=await client.pull(status);stable();
 if(snapshot.authorityId!==status.authorityId||snapshot.revision!==status.revision||snapshot.rows.length!==status.rowCount||snapshot.accounts.length!==status.accountCount)fail();
 const next=prepareFinanceRefresh(original,snapshot);
 // Recheck after the complete paginated pull. If the server changes again,
 // leave the old encrypted revision intact rather than mixing snapshots.
 const latest=await client.status();stable();
 if(latest.authorityId!==status.authorityId||latest.revision!==status.revision||latest.rowCount!==status.rowCount||latest.accountCount!==status.accountCount)fail();
 await verifySaved(original);stable();
 await commit(original,next);
 return {status:'refreshed',revision:snapshot.revision};
}
