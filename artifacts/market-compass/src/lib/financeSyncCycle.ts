/** Bounded, single-flight send/receive cycle for a single unlocked workspace.
 * No timer, persistent credential, or background activity. App must supply
 * the existing exclusive save coordinator, including for manual actions.
 * Conflict/error stops the cycle; no automatic rebase or destructive retry.
 */
import {outboxStatus} from './financeOutbox.ts';
import {runFinanceSessionStep} from './financeSyncSession.ts';
import {runFinanceRefresh} from './financeSyncPull.ts';
import type {SyncWorkspace} from './financeSyncState.ts';
import type {createFinanceSyncClient} from './financeSyncClient.ts';
type Eligible=SyncWorkspace & {currencyReviewRequired?:boolean};
type Client=ReturnType<typeof createFinanceSyncClient>;
type Session<T>={current:()=>T;verifySaved:(expected:T)=>Promise<void>;commit:(expected:T,next:T)=>Promise<void>;isActive:()=>boolean};
type CycleResult={status:'offline'|'busy'|'pending'|'unchanged'|'refreshed';sent:number;revision:number|null};
const MAX_SENDS=3;
export function createFinanceSyncCycle<T extends Eligible>(){
 let running=false;
 return async function run({session,client,isOnline,maxSends=MAX_SENDS}:{session:Session<T>;client:Client;isOnline:()=>boolean;maxSends?:number}):Promise<CycleResult>{
  if(running)return {status:'busy',sent:0,revision:null};
  if(!Number.isInteger(maxSends)||maxSends<1||maxSends>MAX_SENDS)throw Error('Invalid synchronization cycle budget.');
  running=true;
  let sent=0;
  const current=()=>{
   if(!session.isActive())throw Error('Vault session ended. Keep pending changes.');
   const local=session.current(),sync=local.financeSync,journal=outboxStatus(local.financeOutbox);
   if(!sync||sync.version!==1||!Number.isSafeInteger(sync.revision)||sync.revision<0||! /^[a-f0-9]{32}$/.test(sync.authorityId)||
   local.currency!=='ZAR'||local.currencyReviewRequired||!journal.valid||journal.needsReconciliation||sync.prepared!==null&&!journal.pending)throw Error('Finance synchronization requires review.');
   return {sync,journal};
  };
  try{
   let state=current();
   const result=(status:CycleResult['status']):CycleResult=>({status,sent,revision:state.sync.revision});
   if(!isOnline())return result('offline');
   while(state.journal.pending&&sent<maxSends){
    if(!isOnline())return result('offline');
    const step=await runFinanceSessionStep({...session,send:op=>client.send(op)});
    if(step.status!=='acknowledged')throw Error('Pending operation was not acknowledged.');
    sent++;
    state=current();
   }
   if(state.journal.pending)return result('pending');
   if(!isOnline())return result('offline');
   const refreshed=await runFinanceRefresh({...session,client});
   return {status:refreshed.status,sent,revision:refreshed.revision};
  }finally{running=false;}
 };
}
