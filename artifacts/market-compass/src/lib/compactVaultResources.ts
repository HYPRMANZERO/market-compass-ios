/** Conservative runtime budgets, not capability restrictions. No network,
 * device fingerprint persistence, dependency or browser-specific API required.
 * Memory hints are advisory; missing hints select the smallest working set.
 */
export const MIB=1024*1024;
export type DeviceHints={memoryGiB?:number;logicalProcessors?:number;saveData?:boolean;hidden?:boolean;underPressure?:boolean};
export type ResourceBudget={profile:'constrained'|'balanced'|'roomy';cacheBytes:number;maxConcurrent:number;yieldAfterMs:number;allowBackgroundWork:boolean};
const sane=(n:unknown,min:number,max:number):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
export function chooseResourceBudget(hints:DeviceHints={}):ResourceBudget{
 const memory=sane(hints.memoryGiB,0.25,128)?hints.memoryGiB:0;
 const cores=sane(hints.logicalProcessors,1,256)?hints.logicalProcessors:1;
 const profile=hints.underPressure||hints.hidden||hints.saveData||memory<4||cores<4?'constrained':memory>=8&&cores>=8?'roomy':'balanced';
 return {profile,cacheBytes:hints.hidden||hints.underPressure?0:profile==='constrained'?512*1024:profile==='balanced'?2*MIB:4*MIB,maxConcurrent:1,yieldAfterMs:profile==='constrained'?6:10,allowBackgroundWork:!hints.hidden&&!hints.underPressure&&!hints.saveData};
}
export function browserDeviceHints():DeviceHints{
 if(typeof navigator==='undefined')return {};
 const nav=navigator as Navigator&{deviceMemory?:number;connection?:{saveData?:boolean}};
 return {memoryGiB:nav.deviceMemory,logicalProcessors:nav.hardwareConcurrency,saveData:nav.connection?.saveData===true,hidden:typeof document!=='undefined'&&document.visibilityState==='hidden'};
}
/** Cache owns copies, never shares mutable references with a caller. Cache is
 * scoped to one unlocked session and never persisted. Explicit wiping reduces
 * retained plaintext, but JS engines may keep transient copies until GC.
 */
export function createBlockCache(initialLimit:number){
 let limit=0,total=0,disposed=false;const entries=new Map<string,Uint8Array>();
 function check(){if(disposed)throw Error('Block cache is closed.');}
 function remove(key:string){const b=entries.get(key);if(b){total-=b.byteLength;b.fill(0);entries.delete(key);}}
 function trim(){while(total>limit&&entries.size)remove(entries.keys().next().value!);}
 function resize(bytes:number){check();if(!Number.isSafeInteger(bytes)||bytes<0||bytes>4*MIB)throw Error('Invalid block cache budget.');limit=bytes;trim();}
 function clear(){for(const key of entries.keys())remove(key);}
 resize(initialLimit);
 return {
  get(key:string){check();const b=entries.get(key);if(!b)return undefined;entries.delete(key);entries.set(key,b);return b.slice();},
  put(key:string,bytes:Uint8Array){check();if(typeof key!=='string'||key.length>128||!(bytes instanceof Uint8Array))throw Error('Invalid cache block.');remove(key);if(bytes.byteLength===0||bytes.byteLength>limit)return;entries.set(key,bytes.slice());total+=bytes.byteLength;trim();},
  resize,clear:()=>{check();clear();},close:()=>{clear();disposed=true;},stats:()=>({bytes:total,blocks:entries.size,limit})
 };
}
/** Yield between bounded units of work, not inside an IndexedDB transaction.
 * Cancellation never silently discards already-committed data.
 */
export function cooperativeWork(budget:ResourceBudget,signal?:AbortSignal){
 let since=performance.now();
 return async function checkpoint(){
  if(signal?.aborted)throw new DOMException('Operation cancelled.','AbortError');
  if(performance.now()-since>=budget.yieldAfterMs){await new Promise<void>(resolve=>setTimeout(resolve,0));since=performance.now();}
  if(signal?.aborted)throw new DOMException('Operation cancelled.','AbortError');
 };
}
