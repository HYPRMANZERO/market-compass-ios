import {useEffect,useRef,useState} from 'react';
import {Compass,ShieldCheck,RefreshCw} from 'lucide-react';
import {shouldCheckPwaOnResume} from '@/lib/pwaResumeUpdate';
import GlobalDeploymentTracker,{useGlobalDeploymentStatus} from './GlobalDeploymentTracker';
import {currentAssistantEdition} from '@/lib/assistantEdition';

type Phase='downloading'|'verifying'|'waiting'|'activating'|'active'|'failed';
type Progress={type:'MC_UPDATE_STATUS';build:string;phase:Phase;done:number;total:number};
const MARKER='mc-update-target-v1',BUILD=/^[a-f0-9]{16}$/;
const phases:Phase[]=['downloading','verifying','waiting','activating','active','failed'];
const pageBuild=()=>document.querySelector('meta[name="mc-build"]')?.getAttribute('content');
const stages=['Downloading app files','Verifying downloaded files','Waiting for safe activation','Activating the new version','Opening and verifying the new build'];
const valid=(x:unknown):x is Progress=>{
 const p=x as Progress;
 return !!p&&p.type==='MC_UPDATE_STATUS'&&typeof p.build==='string'&&BUILD.test(p.build)&&phases.includes(p.phase)&&Number.isSafeInteger(p.done)&&Number.isSafeInteger(p.total)&&p.done>=0&&p.total>=p.done&&p.total<=20000;
};
function ask(worker:ServiceWorker,message:unknown):Promise<unknown>{
 return new Promise((resolve,reject)=>{
  const channel=new MessageChannel(),timer=window.setTimeout(()=>{channel.port1.close();reject(Error('Update response unavailable'));},5000);
  channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(e.data);};
  try{worker.postMessage(message,[channel.port2]);}catch(e){clearTimeout(timer);channel.port1.close();reject(e);}
 });
}
function pendingTarget(){try{const id=sessionStorage.getItem(MARKER);return id&&BUILD.test(id)?id:null;}catch{return null;}}
export default function PwaUpdateNotice({locked,canApply=()=>false}:{locked:boolean;canApply?:()=>boolean}){
 const [progress,setProgress]=useState<Progress|null>(null),[applying,setApplying]=useState(false),[error,setError]=useState(''),[dismissed,setDismissed]=useState(false);
 const [target,setTarget]=useState(pendingTarget);
 const global=useGlobalDeploymentStatus();
 const globalPending=global?.state==='queued'||global?.state==='running';
 const releaseKey=globalPending?global?.release??'pending':null;
 useEffect(()=>{if(releaseKey)setDismissed(false);},[releaseKey]);
 const registration=useRef<ServiceWorkerRegistration|null>(null),activeTarget=useRef<string|null>(null),applyBusy=useRef(false);
 const activationTimeout=useRef<number|null>(null);
 const clearActivationTimeout=()=>{if(activationTimeout.current!==null){clearTimeout(activationTimeout.current);activationTimeout.current=null;}};
 const gate=useRef({locked,canApply});gate.current={locked,canApply};
 useEffect(()=>{
  if(!import.meta.env.PROD||!('serviceWorker' in navigator))return;
  const sw=navigator.serviceWorker;let disposed=false,last=0,hadController=!!sw.controller;
  const observed=new Map<ServiceWorker,()=>void>();
  const receive=(data:unknown)=>{if(!disposed&&valid(data)&&data.build!==pageBuild()){setProgress(data);if(data.phase==='failed'){setError('The update could not be prepared. Your existing app remains available.');applyBusy.current=false;setApplying(false);}}};
  const read=(worker:ServiceWorker|null)=>{if(worker)void ask(worker,{type:'MC_UPDATE_STATUS_REQUEST'}).then(data=>{
   if(!valid(data))return;
   // Service workers can be terminated and restarted between events. Their
   // browser-owned lifecycle state is more reliable than in-memory counters.
   if(worker.state==='installed')receive({...data,phase:'waiting',done:data.total});
   else if(worker.state==='activated')receive({...data,phase:'active',done:data.total});
   else if(worker.state==='activating')receive({...data,phase:'activating',done:data.total});
   else if(worker.state==='installing')receive(data);
  }).catch(()=>{});};
  const watch=(worker:ServiceWorker|null)=>{
   if(!worker||observed.has(worker))return;
   const change=()=>{
    if(disposed)return;
    if(worker.state==='redundant'){setError('Update interrupted. Your current app remains available.');setApplying(false);applyBusy.current=false;}
    else read(worker);
   };
   worker.addEventListener('statechange',change);observed.set(worker,change);change();
  };
  let reg:ServiceWorkerRegistration|undefined;
  const updateFound=()=>{if(!reg)return;if(reg.active||hadController){setDismissed(false);watch(reg.installing);}};
  const connect=async()=>{const next=await sw.getRegistration(import.meta.env.BASE_URL);if(disposed||!next)return;
   if(reg!==next){reg?.removeEventListener('updatefound',updateFound);reg=next;registration.current=next;reg.addEventListener('updatefound',updateFound);}
   if(reg.waiting){watch(reg.waiting);read(reg.waiting);}if(reg.active&&reg.installing)watch(reg.installing);if(reg.active&&hadController&&!reg.waiting&&!reg.installing)read(reg.active);
  };
  const message=(e:MessageEvent)=>{
   if(!reg||![reg.installing,reg.waiting,reg.active,sw.controller].includes(e.source as ServiceWorker))return;
   if(valid(e.data)&&(hadController||reg.active)&&e.data.phase!=='active')receive(e.data);
  };
  const controllerChanged=()=>{
   const worker=sw.controller,expected=activeTarget.current;
   if(expected&&worker){clearActivationTimeout();void ask(worker,{type:'MC_UPDATE_STATUS_REQUEST'}).then(result=>{
    if(disposed||!valid(result)||result.build!==expected)throw Error('Unexpected build');
    if(!gate.current.locked||!gate.current.canApply())throw Error('Workspace no longer ready');
    // Only the initiating locked tab reloads. Other tabs never reload themselves.
    window.location.reload();
   }).catch(()=>{setError('Activation needs review. Close other Compass windows and reopen after protecting your work.');setApplying(false);applyBusy.current=false;});}
   else if(hadController&&worker){read(worker);setDismissed(false);}
   hadController=true;
  };
  const check=()=>{void connect().then(()=>{
   const now=Date.now();if(!registration.current||!shouldCheckPwaOnResume(last,now,document.visibilityState==='visible',navigator.onLine))return;
   last=now;void registration.current.update().catch(()=>{last=0;});
  }).catch(()=>{});};
  sw.addEventListener('message',message);sw.addEventListener('controllerchange',controllerChanged);
  window.addEventListener('load',check);window.addEventListener('pageshow',check);window.addEventListener('online',check);document.addEventListener('visibilitychange',check);
  check();void sw.ready.then(()=>{if(!disposed)check();});
  return()=>{disposed=true;clearActivationTimeout();reg?.removeEventListener('updatefound',updateFound);for(const [worker,fn] of observed)worker.removeEventListener('statechange',fn);sw.removeEventListener('message',message);sw.removeEventListener('controllerchange',controllerChanged);window.removeEventListener('load',check);window.removeEventListener('pageshow',check);window.removeEventListener('online',check);document.removeEventListener('visibilitychange',check);};
 },[]);
 useEffect(()=>{
  if(!target)return;let disposed=false;
  const finish=async()=>{try{
   const worker=navigator.serviceWorker.controller;if(!worker)throw Error('Controller missing');
   const result=await ask(worker,{type:'MC_UPDATE_STATUS_REQUEST'});
   if(!valid(result)||result.build!==target||document.querySelector('meta[name="mc-build"]')?.getAttribute('content')!==target)throw Error('Build identity mismatch');
   if(!disposed){sessionStorage.removeItem(MARKER);setTarget(null);setProgress(null);}
  }catch{if(!disposed)setError('The new build could not be verified. Continue without clearing your vault, or reopen Compass when online.');}};
  void finish();return()=>{disposed=true;};
 },[target]);
 async function apply(){
  if(applyBusy.current||!locked||!canApply()||!progress||!['waiting','active'].includes(progress.phase))return;
  const worker=progress.phase==='active'?navigator.serviceWorker.controller:registration.current?.waiting;if(!worker)return;
  applyBusy.current=true;setApplying(true);setError('');
  try{
   const status=await ask(worker,{type:'MC_UPDATE_STATUS_REQUEST'});
   if(!valid(status)||status.build!==progress.build||!gate.current.locked||!gate.current.canApply())throw Error('Update changed');
   sessionStorage.setItem(MARKER,status.build);activeTarget.current=status.build;
   if(worker.state==='activated'){window.location.reload();return;}
   activationTimeout.current=window.setTimeout(()=>{
    activeTarget.current=null;applyBusy.current=false;setApplying(false);setError('Activation did not finish. Keep the encrypted backup and reopen Compass when ready.');
    try{sessionStorage.removeItem(MARKER);}catch{}
   },30000);
   const response=await ask(worker,{type:'MC_UPDATE_APPLY',build:status.build}) as {ok?:boolean;reason?:string};
   if(!response?.ok)throw Error('Close other Compass windows before applying this update.');
  }catch(e){clearActivationTimeout();activeTarget.current=null;try{sessionStorage.removeItem(MARKER);}catch{}setError(e instanceof Error?e.message:'Update unavailable');setApplying(false);applyBusy.current=false;}
 }
 if(!target&&(!progress||dismissed)&&(!globalPending||dismissed)&&!error)return locked?<details className="fixed bottom-[calc(84px+env(safe-area-inset-bottom))] right-3 z-[90] max-w-[min(90vw,360px)] rounded-xl border border-border bg-card p-2 text-foreground shadow-sm"><summary className="cursor-pointer text-[11px] font-semibold">Release status</summary><GlobalDeploymentTracker status={global}/></details>:null;
 const index=target?4:progress?.phase==='downloading'?0:progress?.phase==='verifying'?1:progress?.phase==='waiting'?2:progress?.phase==='activating'?3:4;
 const full=locked&&(applying||!!target||(!!progress||globalPending)&&!dismissed&&canApply());
 const title=error?'Compass update needs attention':!progress&&globalPending?'Compass release in progress':target?'Verifying Compass update':['waiting','active'].includes(progress?.phase??'')?'Compass update ready':'Compass is updating';
 const close=()=>{clearActivationTimeout();activeTarget.current=null;applyBusy.current=false;setApplying(false);setDismissed(true);setError('');try{sessionStorage.removeItem(MARKER);}catch{}if(target){try{sessionStorage.removeItem(MARKER);}catch{}setTarget(null);}};
 if(!full)return <aside role="status" data-testid="compass-update-available" className="fixed bottom-[calc(96px+env(safe-area-inset-bottom))] left-3 right-3 z-[100] mx-auto max-w-lg rounded-2xl border border-border bg-card p-4 text-foreground shadow-xl">
 <p className="text-sm font-bold">{title}</p><p className="mt-1 text-xs">{error||(!progress&&globalPending?'Release is being prepared on the server':stages[index])}. {locked?'Clear the password field to open the update screen.':'Save your work, export a backup and lock Compass to apply safely.'}</p>
 <GlobalDeploymentTracker status={global}/>
 <button type="button" onClick={close} className="mt-2 min-h-11 rounded-xl border border-border px-4 text-xs font-semibold">Later</button></aside>;
 return <section role="dialog" aria-modal="true" aria-label="Compass update tracker" data-testid="compass-update-tracker" className="fixed inset-0 z-[1000] overflow-y-auto overscroll-contain bg-background text-foreground px-4 pt-[calc(18px+env(safe-area-inset-top))] pb-[calc(20px+env(safe-area-inset-bottom))]">
 <div className="mx-auto max-w-lg space-y-5">
 <header className="flex items-center gap-3 border-b border-border pb-4 font-bold"><Compass size={32} className="text-primary"/>{currentAssistantEdition()==='finance'?'Compass Financial Advisor':'Market Compass'}</header>
 <div className="text-center space-y-3"><div className="mx-auto grid h-28 w-28 place-items-center rounded-full border-4 border-primary/30 text-primary"><RefreshCw size={50}/></div><h1 className="text-2xl font-extrabold">{title}</h1><p className="text-sm leading-6 text-muted-foreground">{error||'The new app version is prepared separately from your workspace. Keep Compass open while applying the update.'}</p></div>
 <div className="rounded-3xl border border-border bg-card p-5 text-center space-y-2"><ShieldCheck size={32} className="mx-auto text-primary"/><h2 className="font-bold">Your encrypted workspace stays separate</h2><p className="text-sm text-muted-foreground">This update changes app files only. It does not clear your saved financial records or IndexedDB.</p></div>
 <GlobalDeploymentTracker status={global}/>
 <div aria-live="polite" className="rounded-3xl border border-border bg-card p-5 space-y-4">
 <div className="flex justify-between gap-2 text-sm font-bold"><span>Live update tracker</span><span>{error?'Paused':!progress&&!target?'Not started':('Step '+(index+1)+' of '+stages.length)}</span></div>
 <div className="flex gap-1.5" aria-label={'Step '+(index+1)+' of '+stages.length}>{stages.map((step,i)=><span key={step} className={'h-2 flex-1 rounded-full '+(!error&&(progress||target)&&i<=index?'bg-primary':'bg-muted')}/>)}</div>
 <p className="text-sm"><strong>Now:</strong> {!progress&&!target?'Waiting for a published device update':stages[index]}</p>{!error&&(progress||target)&&index<4&&<p className="text-sm text-muted-foreground">Next: {stages[index+1]}</p>}
 {progress&&progress.total>0&&<p className="text-xs text-muted-foreground">{progress.done} of {progress.total} static files cached</p>}
 {!applying&&!target&&['waiting','active'].includes(progress?.phase??'')&&<button type="button" disabled={!canApply()} onClick={()=>void apply()} className="min-h-12 w-full rounded-xl bg-primary text-primary-foreground font-semibold">Apply update</button>}
 {(!applying&&!target||error)&&<button type="button" onClick={close} className="min-h-11 w-full rounded-xl border border-border font-semibold">Continue without updating</button>}
 </div><p className="rounded-2xl bg-muted p-4 text-center text-xs">No estimated percentage. Progress follows actual service-worker events.</p>
 </div></section>;
}
