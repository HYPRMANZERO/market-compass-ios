import { useState } from 'react';
const KEY='mc:personal:build-tracker-url:v1';
function validUrl(value:string):string {
  try {
    const url=new URL(value.trim());
    if(url.protocol!=='https:' || !url.hostname.endsWith('.ts.net') || url.port!=='8443' || url.username || url.password || url.pathname!=='/' || url.search || url.hash) return '';
    return url.origin+'/';
  } catch { return ''; }
}
export default function BuildTrackerPage(){
  const [saved,setSaved]=useState(()=>{try{return validUrl(localStorage.getItem(KEY)||'')}catch{return ''}});
  const [draft,setDraft]=useState(saved);
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  const save=()=>{const next=validUrl(draft);if(!next){setError('Enter the private HTTPS Tailscale tracker URL on port 8443.');return;}try{localStorage.setItem(KEY,next)}catch{}setSaved(next);setError('');setRefresh(n=>n+1)};
  return <section className="mx-auto max-w-6xl space-y-4" data-testid="personal-build-tracker">
    <div><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Engineering · Personal only</p><h1 className="text-2xl font-bold">Build Tracker</h1><p className="text-sm text-muted-foreground">Live build evidence from your private Compass host. Requires your authorised Tailscale connection. No engineering data is hosted on GitHub Pages.</p></div>
    <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();save()}}>
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">Private tracker URL<input type="url" className="w-full rounded-xl border border-border bg-background p-2" value={draft} onChange={e=>setDraft(e.target.value)} placeholder="https://your-host.your-tailnet.ts.net:8443/" required /></label>
      <button type="submit" className="rounded-xl bg-primary px-4 py-2 text-primary-foreground">Connect</button>
    </form>
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    {saved&&<><div className="flex flex-wrap gap-3 text-sm"><a href={saved} target="_blank" rel="noopener noreferrer" className="underline">Open standalone tracker</a><button type="button" className="underline" onClick={()=>setRefresh(n=>n+1)}>Reload tracker</button><button type="button" className="underline" onClick={()=>{try{localStorage.removeItem(KEY)}catch{}setSaved('');setDraft('')}}>Disconnect</button></div><iframe key={refresh} title="Private Compass Build Tracker" src={saved} referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin" className="w-full rounded-xl border border-border bg-background" style={{height:'min(75dvh, 950px)',minHeight:480}}/><p className="text-xs text-muted-foreground">If your browser blocks the private network frame, open the standalone tracker instead.</p></>}
  </section>
}
