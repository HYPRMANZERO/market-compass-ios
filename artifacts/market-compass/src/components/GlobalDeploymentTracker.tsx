import {useEffect,useState} from 'react';
import {ledgerEndpoint} from '@/lib/financeSyncClient';
import {currentAssistantEdition} from '@/lib/assistantEdition';
import {fetchGlobalDeployment,GLOBAL_STATUS_INTERVAL_MS,type GlobalDeployment} from '@/lib/globalDeploymentStatus';
export function useGlobalDeploymentStatus(){
 const [status,setStatus]=useState<GlobalDeployment|null>(null);
 useEffect(()=>{
  if(!import.meta.env.PROD)return;
  const edition=currentAssistantEdition();
  try{ledgerEndpoint(edition,window.location.origin);}catch{return;}

  // A single bounded poll while this view is mounted, online and foregrounded.
  let disposed=false,busy=false,last=0;
  const check=async()=>{
   if(disposed||busy||!navigator.onLine||document.visibilityState!=='visible'||Date.now()-last<GLOBAL_STATUS_INTERVAL_MS)return;
   busy=true;last=Date.now();
   try{const next=await fetchGlobalDeployment(edition);if(!disposed)setStatus(next);}
   finally{busy=false;}
  };
  void check();const interval=window.setInterval(()=>void check(),GLOBAL_STATUS_INTERVAL_MS);
  window.addEventListener('online',check);document.addEventListener('visibilitychange',check);
  return()=>{disposed=true;clearInterval(interval);window.removeEventListener('online',check);document.removeEventListener('visibilitychange',check);};
 },[]);
 return status;
}
export default function GlobalDeploymentTracker({status}:{status:GlobalDeployment|null}){
 const label=status?.state==='published'?'Published':status?.state==='running'?'In progress':status?.state==='queued'?'Queued':status?.state==='failed'?'Failed':status?.state==='cancelled'?'Cancelled':'Unknown';
 return <section aria-label="Global deployment status" aria-live="polite" className="rounded-2xl border border-border bg-card p-4 space-y-2">
  <div className="flex flex-wrap justify-between gap-2 text-sm font-bold"><span>Global deployment</span><span>{label}</span></div>
  <p className="text-xs text-muted-foreground">{status?.detail??'Checking release status when online.'}</p>
  {status?.release&&<p className="text-xs">Release {status.release}</p>}
  {status&&<p className="text-[11px] text-muted-foreground">Last checked {new Date(status.observedAt).toLocaleTimeString()} · release status is separate from installation on this device.</p>}
 </section>;
}
