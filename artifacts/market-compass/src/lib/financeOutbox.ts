/** Encrypted-workspace journal. No network, credentials or plaintext storage.
 * Capture all local ledger/account mutations, including unsupported server edits.
 * Legacy vault contents are not enrolled or uploaded automatically.
 */
import type {ExpenseEntry} from './monthlyExpenses.ts';
export type SyncAccount={id:string;name:string;balance:string;apr:string;minimumPayment:string};
type Change<T>={id:string;before:T|null;after:T|null};
export type FinanceChange={id:string;createdAt:string;currencyBefore:string;currencyAfter:string;ledger:Change<ExpenseEntry>[];accounts:Change<SyncAccount>[]};
export type FinanceOutbox={version:1;changes:FinanceChange[];needsReconciliation:boolean};
export type FinanceWorkspace={expenseEntries:ExpenseEntry[];accounts:SyncAccount[];currency:string;financeOutbox?:FinanceOutbox};
const MAX_CHANGES=1000,MAX_BYTES=2*1024*1024,MAX_RECORDS=10000;
export const emptyFinanceOutbox=():FinanceOutbox=>({version:1,changes:[],needsReconciliation:false});
function equal<T>(a:T,b:T){return JSON.stringify(a)===JSON.stringify(b);}
function index<T extends {id:string}>(rows:readonly T[]){
 if(!Array.isArray(rows)||rows.length>MAX_RECORDS)throw Error('Finance journal requires reconciliation.');
 const result=new Map<string,T>();
 for(const row of rows){
  if(!row||typeof row.id!=='string'||!row.id||row.id.length>120||result.has(row.id))throw Error('Finance journal requires reconciliation.');
  result.set(row.id,row);
 }
 return result;
}
function differences<T extends {id:string}>(before:readonly T[],after:readonly T[]):Change<T>[]{
 if(before===after)return [];
 const old=index(before),next=index(after),changes:Change<T>[]=[];
 for(const [id,value] of old){
  const updated=next.get(id);
  if(!updated||!equal(value,updated))changes.push({id,before:value,after:updated??null});
 }
 for(const [id,value] of next)if(!old.has(id))changes.push({id,before:null,after:value});
 return changes;
}
function validJournal(value:unknown):value is FinanceOutbox{
 if(!value||typeof value!=='object')return false;
 const state=value as FinanceOutbox;
 if(state.version!==1||typeof state.needsReconciliation!=='boolean'||!Array.isArray(state.changes)||state.changes.length>MAX_CHANGES)return false;
 const ids=new Set<string>();
 for(const batch of state.changes){
  if(!batch||typeof batch.id!=='string'||!batch.id||ids.has(batch.id)||!Number.isFinite(Date.parse(batch.createdAt))||
    !/^\p{Lu}{3}$/u.test(batch.currencyBefore)||!/^\p{Lu}{3}$/u.test(batch.currencyAfter)||
    !Array.isArray(batch.ledger)||!Array.isArray(batch.accounts)||!batch.ledger.length&&!batch.accounts.length&&batch.currencyBefore===batch.currencyAfter)return false;
  ids.add(batch.id);
  for(const row of [...batch.ledger,...batch.accounts]){
   if(!row||typeof row.id!=='string'||!row.id||row.before===null&&row.after===null||
    row.before!==null&&row.before?.id!==row.id||row.after!==null&&row.after?.id!==row.id)return false;
  }
 }
 return true;
}
export function outboxStatus(value:unknown){
 if(value===undefined)return {pending:0,needsReconciliation:false,valid:true};
 if(!validJournal(value))return {pending:0,needsReconciliation:true,valid:false};
 return {pending:value.changes.length,needsReconciliation:value.needsReconciliation,valid:true};
}
/** Capture pure state transitions, never change restored data or replay queues.
 * On capacity/malformed input keep existing local finance changes, preserve
 * existing queue, and require explicit full reconciliation. Never evict jobs.
 */
export function captureFinanceChange<T extends FinanceWorkspace>(before:T,after:T,id:string,createdAt:string):T{
 if(before===after||before.expenseEntries===after.expenseEntries&&before.accounts===after.accounts&&before.currency===after.currency)return after;
 const state=before.financeOutbox===undefined?emptyFinanceOutbox():before.financeOutbox;
 // Do not overwrite a malformed/future-version journal. The local ledger is
 // still saved and the status panel asks for reconciliation.
 if(!validJournal(state))return {...after,financeOutbox:state};
 const reconcile=()=>({...after,financeOutbox:{...state,needsReconciliation:true}});
 if(state.needsReconciliation)return reconcile();
 try{
  const ledger=differences(before.expenseEntries??[],after.expenseEntries??[]);
  const accounts=differences(before.accounts??[],after.accounts??[]);
  if(!ledger.length&&!accounts.length&&before.currency===after.currency)return {...after,financeOutbox:state};
  if(!id||id.length>120||state.changes.some(c=>c.id===id)||!Number.isFinite(Date.parse(createdAt))||state.changes.length>=MAX_CHANGES)return reconcile();
  // Clone to ensure queued before/after evidence never aliases later UI edits.
  const change=JSON.parse(JSON.stringify({id,createdAt,currencyBefore:before.currency,currencyAfter:after.currency,ledger,accounts})) as FinanceChange;
  const queue:FinanceOutbox={version:1,changes:[...state.changes,change],needsReconciliation:false};
  if(new TextEncoder().encode(JSON.stringify(queue)).byteLength>MAX_BYTES)return reconcile();
  return {...after,financeOutbox:queue};
 }catch{return reconcile();}
}
