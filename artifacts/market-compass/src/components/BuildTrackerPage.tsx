import {useEffect,useRef,useState} from 'react';
import {useLocation} from 'wouter';
import {mountBuildTracker} from './buildTrackerView.js';
import './buildTracker.css';
const KEY='mc:personal:build-tracker-url:v1';
function validUrl(value:string):string{try{const u=new URL(value.trim());return u.protocol==='https:'&&u.hostname.endsWith('.ts.net')&&u.port==='8443'&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash?u.origin+'/':''}catch{return ''}}
export default function BuildTrackerPage(){
 const [,navigate]=useLocation();const root=useRef<HTMLDivElement>(null);
 const [saved,setSaved]=useState(()=>{try{return validUrl(localStorage.getItem(KEY)||'')}catch{return ''}});
 const [draft,setDraft]=useState(saved),[editing,setEditing]=useState(!saved),[error,setError]=useState('');
 useEffect(()=>{document.documentElement.classList.add('cbt-lock');return()=>document.documentElement.classList.remove('cbt-lock')},[]);
 useEffect(()=>{if(editing||!saved||!root.current)return;return mountBuildTracker(root.current,{exit:()=>navigate('/'),settings:()=>{setDraft(saved);setEditing(true)},standaloneUrl:saved,load:async()=>{const controller=new AbortController();const timer=window.setTimeout(()=>controller.abort(),12000);try{const r=await fetch(new URL('api/status',saved),{cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal,referrerPolicy:'no-referrer'});if(!r.ok)throw Error('Private tracker unavailable');return await r.json()}finally{window.clearTimeout(timer)}}})},[saved,editing,navigate]);
 function connect(){const next=validUrl(draft);if(!next){setError('Enter a private HTTPS Tailscale tracker URL on port 8443.');return}try{localStorage.setItem(KEY,next)}catch{}setSaved(next);setEditing(false);setError('')}
 return <div className="cbt-overlay" data-testid="personal-build-tracker">{editing?<section className="cbt"><header className="cbt-header"><button type="button" className="cbt-back" onClick={()=>navigate('/')}>‹ Back</button><div className="cbt-brand"><div className="cbt-kicker">COMPASS / ENGINEERING</div><h1>Build Tracker</h1></div></header><form className="cbt-config" onSubmit={e=>{e.preventDefault();connect()}}><h2>Private connection</h2><p className="cbt-muted">Connect to your authorised Tailscale host. Build data stays on your private network.</p><label>Tracker URL<input className="cbt-input" type="url" value={draft} onChange={e=>setDraft(e.target.value)} placeholder="https://your-host.your-tailnet.ts.net:8443/" required/></label>{error&&<p role="alert" className="cbt-status-B">{error}</p>}<button className="cbt-button" type="submit">Connect</button>{saved&&<button type="button" className="cbt-button" onClick={()=>setEditing(false)}>Cancel</button>}</form></section>:<div ref={root}/>}</div>
}
