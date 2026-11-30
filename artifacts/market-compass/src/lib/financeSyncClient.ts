/** Private v2 transport foundation. No enrollment, automatic upload or
 * journal deletion. Caller must persist exact prepared operation BEFORE send.
 * Only the existing owner-approved primary is a financial authority. */
import type {FinanceChange,FinanceOutbox,SyncAccount} from './financeOutbox.ts';
import {validateExpenseEntry,type ExpenseEntry} from './monthlyExpenses.ts';
export const PERSONAL_SYNC_ORIGIN='https://hyprmanzero.github.io';
export const PRIMARY_SYNC_ORIGIN='https://hyprbox.taila14c4b.ts.net';
export const FINANCE_SYNC_ORIGIN='https://concrete-sharper-depict.ngrok-free.dev';
const ID=/^[a-f0-9]{32}$/,TOKEN=/^[A-Za-z0-9_-]{64,128}$/;
const MAX_REQUEST=32*1024,MAX_REPLY=256*1024;
/** Only explicitly classified temporary transport errors may be retried by
 * the foreground scheduler. Conflicts, authorization and invalid data stop. */
export class FinanceTemporaryTransportError extends Error{
 constructor(){super('Ledger temporarily unavailable; keep pending changes.');this.name='FinanceTemporaryTransportError';}
}
const size=(s:string)=>new TextEncoder().encode(s).byteLength;
const revision=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export function ledgerEndpoint(edition:'personal'|'finance',pageOrigin:string){
 if(edition==='personal'&&pageOrigin===PERSONAL_SYNC_ORIGIN)return PRIMARY_SYNC_ORIGIN+'/api/personal/ledger/sync';
 if(edition==='finance'&&pageOrigin===FINANCE_SYNC_ORIGIN)return FINANCE_SYNC_ORIGIN+'/api/ledger/sync';
 throw Error('Unapproved synchronization origin.');
}
export type PreparedFinanceMutation={authorityId:string;baseRevision:number;operationId:string;body:string};
export function prepareFinanceMutation(journal:FinanceOutbox,authorityId:string,baseRevision:number):PreparedFinanceMutation|null{
 if(!ID.test(authorityId)||!revision(baseRevision)||journal.version!==1||journal.needsReconciliation||!Array.isArray(journal.changes))throw Error('Finance reconciliation required.');
 const change=journal.changes[0];
 if(!change)return null;
 if(typeof change.id!=='string'||!change.id||change.currencyBefore!=='ZAR'||change.currencyAfter!=='ZAR'||!Array.isArray(change.ledger)||!Array.isArray(change.accounts))throw Error('Finance reconciliation required.');
 const count=change.ledger.length+change.accounts.length;
 if(count<1||count>30)throw Error('Review batch size before synchronization.');
 const body=JSON.stringify({op:'mutate-v2',input:{authorityId,baseRevision,change}});
 if(size(body)>MAX_REQUEST)throw Error('Review batch size before synchronization.');
 return {authorityId,baseRevision,operationId:change.id,body};
}
function checkPrepared(prepared:PreparedFinanceMutation){
 if(!ID.test(prepared.authorityId)||!revision(prepared.baseRevision)||typeof prepared.body!=='string'||size(prepared.body)>MAX_REQUEST)throw Error('Invalid persisted operation.');
 const parsed=JSON.parse(prepared.body);
 if(parsed?.op!=='mutate-v2'||parsed.input?.authorityId!==prepared.authorityId||parsed.input?.baseRevision!==prepared.baseRevision||parsed.input?.change?.id!==prepared.operationId)throw Error('Invalid persisted operation.');
 const expected=prepareFinanceMutation({version:1,needsReconciliation:false,changes:[parsed.input.change as FinanceChange]},prepared.authorityId,prepared.baseRevision);
 if(!expected||expected.body!==prepared.body)throw Error('Invalid persisted operation.');
 return parsed.input.change.ledger.length+parsed.input.change.accounts.length;
}
async function readReply(response:Response){
 if(!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')??'')||!response.body)throw Error('Unexpected finance response.');
 const length=response.headers.get('content-length');
 if(length!==null&&(!/^\d{1,9}$/.test(length)||Number(length)>MAX_REPLY)){await response.body.cancel();throw Error('Unexpected finance response.');}
 const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let total=0,text='';
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   total+=value.byteLength;if(total>MAX_REPLY){await reader.cancel();throw Error('Unexpected finance response.');}
   text+=decoder.decode(value,{stream:true});
  }
  const result:unknown=JSON.parse(text+decoder.decode());
  if(!object(result)||typeof result.ok!=='boolean')throw Error('Unexpected finance response.');
  return result;
 }finally{reader.releaseLock();}
}
export type FinanceSnapshot={authorityId:string;revision:number;rows:ExpenseEntry[];accounts:SyncAccount[]};
function snapshotRow(value:unknown):ExpenseEntry{
 if(!object(value)||Object.keys(value).some(k=>!['id','date','recordedAt','kind','category','description','paidVia','amount','currency','debtAccountId','accountLabel','remainingBalance','note'].includes(k)))throw Error('Invalid remote finance record.');
 const row=value as ExpenseEntry;
 validateExpenseEntry(row);
 if(row.currency!=='ZAR'||!row.id||!Number.isFinite(Date.parse(row.recordedAt)))throw Error('Invalid remote finance record.');
 return row;
}
function snapshotAccount(value:unknown):SyncAccount{
 if(!object(value)||Object.keys(value).sort().join(',')!=='apr,balance,id,minimumPayment,name')throw Error('Invalid remote account.');
 const a=value as SyncAccount;
 if(typeof a.id!=='string'||!a.id||a.id.length>120||typeof a.name!=='string'||!a.name.trim()||a.name.length>100||
 ![a.balance,a.apr,a.minimumPayment].every(v=>typeof v==='string'&&(v===''||/^\d{1,11}(?:\.\d{1,2})?$/.test(v))))throw Error('Invalid remote account.');
 return a;
}
export type SyncReceipt={operationId:string;authorityId:string;revision:number;count:number;status:'committed'|'replayed'};
export function createFinanceSyncClient({edition,pageOrigin,credential,fetchImpl=fetch,canRequest=()=>true}:{
 edition:'personal'|'finance';pageOrigin:string;credential:string;fetchImpl?:typeof fetch;canRequest?:()=>boolean;
}){
 const endpoint=ledgerEndpoint(edition,pageOrigin);
 if(typeof credential!=='string'||!TOKEN.test(credential))throw Error('Ledger enrollment required.');
 async function request(body:string){
  if(!canRequest())throw Error('Finance session paused; keep pending changes.');
  if(size(body)>MAX_REQUEST)throw Error('Review batch size before synchronization.');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  try{
   let response:Response;
   try{response=await fetchImpl(endpoint,{method:'POST',mode:'cors',credentials:edition==='finance'?'same-origin':'omit',
    redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:controller.signal,
    headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json'},body});}
   catch(error){if(error instanceof TypeError||controller.signal.aborted)throw new FinanceTemporaryTransportError();throw error;}
   if(!canRequest()){await response.body?.cancel();throw Error('Finance session paused; keep pending changes.');}
   if([429,502,503,504].includes(response.status)){await response.body?.cancel();throw new FinanceTemporaryTransportError();}
   if(response.redirected)throw Error('Unexpected finance response.');
   if(response.status===401||response.status===403){await response.body?.cancel();throw Error('Ledger authorization required.');}
   if(response.status!==200&&response.status!==409){await response.body?.cancel();throw Error('Ledger unavailable; keep pending changes.');}
   const result=await readReply(response);
   if(result.ok!==(response.status===200))throw Error('Unexpected finance response.');
   if(response.status===409)throw Error('Finance reconciliation required; keep pending changes.');
   return result;
  }finally{clearTimeout(timer);}
 }
 return {
  async status(){
   const r=await request(JSON.stringify({op:'status-v2'}));
   if(r.status!=='ready'||r.protocol!==2||typeof r.authorityId!=='string'||!ID.test(r.authorityId)||!revision(r.revision)||!revision(r.rowCount)||r.rowCount>10000||!revision(r.accountCount)||r.accountCount>200)throw Error('Unexpected finance authority status.');
   return {authorityId:r.authorityId,revision:r.revision,rowCount:r.rowCount,accountCount:r.accountCount};
  },
  async pull(expected:{authorityId:string;revision:number;rowCount:number;accountCount:number}):Promise<FinanceSnapshot>{
   if(!ID.test(expected.authorityId)||!revision(expected.revision)||!revision(expected.rowCount)||expected.rowCount>10000||!revision(expected.accountCount)||expected.accountCount>200)throw Error('Invalid finance snapshot request.');
   async function collection<T extends {id:string}>(name:'rows'|'accounts',count:number,validate:(v:unknown)=>T):Promise<T[]>{
    const items:T[]=[],seen=new Set<string>();
    let offset=0;
    do{
     const r=await request(JSON.stringify({op:'pull-v2',authorityId:expected.authorityId,revision:expected.revision,collection:name,offset}));
     if(r.status!=='page-v2'||r.authorityId!==expected.authorityId||r.revision!==expected.revision||r.collection!==name||r.offset!==offset||
      !Array.isArray(r.items)||r.items.length>50||offset+r.items.length>count)throw Error('Invalid remote finance page.');
     for(const raw of r.items){const item=validate(raw);if(seen.has(item.id))throw Error('Repeated remote record.');seen.add(item.id);items.push(item);}
     const end=offset+r.items.length;
     if(r.nextOffset===null){if(end!==count)throw Error('Incomplete finance snapshot.');break;}
     if(!r.items.length||r.nextOffset!==end||end>=count)throw Error('Invalid remote page offset.');
     offset=end;
    }while(true);
    return items;
   }
   const rows=await collection('rows',expected.rowCount,snapshotRow);
   const accounts=await collection('accounts',expected.accountCount,snapshotAccount);
   return {authorityId:expected.authorityId,revision:expected.revision,rows,accounts};
  },
  /** A timeout or conflict must keep the exact persisted body, not regenerate
   * a new ID or base revision. Receipt is evidence, not a local commit. */
  async send(prepared:PreparedFinanceMutation):Promise<SyncReceipt>{
   const count=checkPrepared(prepared);
   const r=await request(prepared.body);
   if((r.status!=='committed'&&r.status!=='replayed')||r.authorityId!==prepared.authorityId||r.revision!==prepared.baseRevision+1||r.count!==count)throw Error('Unverified finance acknowledgement; keep pending changes.');
   return {operationId:prepared.operationId,authorityId:prepared.authorityId,revision:r.revision as number,count,status:r.status};
  }
 };
}
