/** Foreground-only scheduler foundation. Explicit start/stop; no storage,
 * credential ownership, listeners or service worker. Integrating UI must
 * call notify when visibility, online state, or saved edits change and
 * stop on lock. A caller must use the supplied active predicate for both
 * session operations and transport canRequest. Already transmitted requests
 * cannot be undone; their durable prepared operation remains retryable.
 */
import {FinanceTemporaryTransportError} from './financeSyncClient.ts';
type Outcome={status:'offline'|'busy'|'pending'|'unchanged'|'refreshed';sent:number;revision:number|null};
type State='stopped'|'paused'|'waiting'|'running'|'retrying'|'review';
type Timer=ReturnType<typeof setTimeout>;
const IDLE=60000,SHORT=5000,BASE=15000,MAX_FAILURES=4;
export function createFinanceSyncScheduler({eligible,run,onState=()=>{},schedule=setTimeout,cancel=clearTimeout}:{
 eligible:()=>boolean;run:(active:()=>boolean)=>Promise<Outcome>;onState?:(state:State)=>void;
 schedule?:(callback:()=>void,ms:number)=>Timer;cancel?:(timer:Timer)=>void;
}){
 let enabled=false,busy=false,blocked=false,epoch=0,failures=0,timer:Timer|undefined,state:State='stopped';
 const publish=(next:State)=>{state=next;onState(next);};
 const clear=()=>{if(timer!==undefined){cancel(timer);timer=undefined;}};
 const available=()=>enabled&&!blocked&&eligible();
 const queue=(ms:number,next:State)=>{
  clear();if(!available()||busy)return;
  publish(next);const version=epoch;
  timer=schedule(()=>{timer=undefined;if(version===epoch)void tick();},ms);
 };
 const tick=async()=>{
  if(!available()||busy)return;
  busy=true;const version=epoch;
  const active=()=>version===epoch&&available();
  publish('running');
  let delay=IDLE,next:State='waiting';
  try{
   const result=await run(active);
   if(!active())return;
   failures=0;
   if(result.status==='pending'||result.status==='busy')delay=SHORT;
   else if(result.status==='offline')delay=IDLE;
  }catch(error){
   if(!active())return;
   if(error instanceof FinanceTemporaryTransportError&&++failures<MAX_FAILURES){
    delay=BASE*2**(failures-1);next='retrying';
   }else{blocked=true;publish('review');}
  }finally{
   busy=false;
   if(enabled&&!blocked){
    if(!eligible())publish('paused');
    else if(version!==epoch)queue(SHORT,'waiting');
    else queue(delay,next);
   }
  }
 };
 return {
  start(){if(enabled)return;enabled=true;blocked=false;failures=0;epoch++;if(eligible())queue(0,'waiting');else publish('paused');},
  stop(){enabled=false;epoch++;clear();publish('stopped');},
  notify(){
   if(!enabled||blocked)return;
   if(!eligible()){epoch++;clear();publish('paused');return;}
   if(busy||timer!==undefined)return;
   queue(SHORT,'waiting');
  },
  /** Only explicit owner retry after reviewing the cause resets a block. */
  retry(){if(!enabled||!blocked||busy)return;blocked=false;failures=0;epoch++;if(eligible())queue(0,'waiting');else publish('paused');},
  getState:()=>state
 };
}
