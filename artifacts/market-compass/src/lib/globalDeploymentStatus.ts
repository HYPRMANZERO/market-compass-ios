/** Read-only release telemetry. Public Pages status comes from the exact
 * main-branch publishing workflow; Finance uses its protected same-origin
 * gateway. Neither feed can authorize reload, ledger changes or maintenance.
 */
export type GlobalDeployment={source:'pages'|'finance';state:'queued'|'running'|'published'|'failed'|'cancelled'|'unknown';observedAt:number;release:string|null;detail:string};
const API='https://api.github.com/repos/HYPRMANZERO/market-compass-ios/actions/workflows/pages.yml/runs?branch=main&per_page=1';
const unknown=(source:GlobalDeployment['source'],now:number):GlobalDeployment=>({source,state:'unknown',observedAt:now,release:null,detail:'Release status unavailable'});
export const GLOBAL_STATUS_INTERVAL_MS=120000;
const timestamp=(x:unknown)=>typeof x==='string'&&Number.isFinite(Date.parse(x))?Date.parse(x):NaN;
export function parsePagesStatus(data:unknown,now=Date.now()):GlobalDeployment{
 const unavailable=unknown('pages',now);
 const run=(data as {workflow_runs?:unknown[]})?.workflow_runs?.[0] as {head_branch?:string;head_sha?:string;status?:string;conclusion?:string;updated_at?:string}|undefined;
 if(!run||run.head_branch!=='main'||typeof run.head_sha!=='string'||!/^[a-f0-9]{40}$/.test(run.head_sha)||!Number.isFinite(timestamp(run.updated_at))||timestamp(run.updated_at)>now+300000)return unavailable;
 const state=run.status==='completed'?(run.conclusion==='success'?'published':run.conclusion==='cancelled'?'cancelled':'failed'):
 ['queued','requested','pending','waiting'].includes(run.status??'')?'queued':run.status==='in_progress'?'running':'unknown';
 // Do not mistake an abandoned or stale runner for an active deployment.
 if((state==='running'||state==='queued')&&now-timestamp(run.updated_at)>7200000)return unavailable;
 return {source:'pages',state,observedAt:now,release:run.head_sha.slice(0,12),detail:state==='published'?'Pages publishing workflow succeeded; device installation is separate':state==='running'?'Pages build, tests or publishing in progress':state==='queued'?'Pages release queued':state==='failed'?'Pages release failed':state==='cancelled'?'Pages release cancelled':'Release status unavailable'};
}
export function parseFinanceStatus(data:unknown,now=Date.now()):GlobalDeployment{
 const unavailable=unknown('finance',now);
 const p=data as {schema?:string;state?:string;build?:string|null;updatedAt?:string};
 if(!p||Object.keys(p).sort().join(',')!=='build,schema,state,updatedAt'||p.schema!=='mc-finance-release-v1'||!['queued','running','published','failed','cancelled'].includes(p.state??'')||
 (p.build!==null&&(typeof p.build!=='string'||!/^[a-f0-9]{16}$/.test(p.build)))||!Number.isFinite(timestamp(p.updatedAt))||timestamp(p.updatedAt)>now+300000)return unavailable;
 const state=p.state as GlobalDeployment['state'];
 if(state==='published'&&!p.build||(['queued','running'].includes(state)&&now-timestamp(p.updatedAt)>7200000))return unavailable;
 return {source:'finance',state,observedAt:now,release:p.build??null,detail:state==='published'?'Protected Finance gateway serves the reported build':state==='running'?'Finance release operation in progress':state==='queued'?'Finance release queued':state==='failed'?'Finance release failed':'Finance release cancelled'};
}
export async function fetchGlobalDeployment(edition:'personal'|'finance',fetchImpl:typeof fetch=fetch,now=Date.now()):Promise<GlobalDeployment>{
 const source=edition==='personal'?'pages':'finance';
 try{
  const response=await fetchImpl(edition==='personal'?API:new URL('deployment-status.json',new URL(import.meta.env?.BASE_URL??'/market-compass-ios/',window.location.origin)).href,
   {cache:'no-store',credentials:edition==='personal'?'omit':'same-origin',redirect:'error',referrerPolicy:'no-referrer',headers:{Accept:'application/json'},signal:AbortSignal.timeout(6000)});
  if(!response.ok||!response.headers.get('Content-Type')?.includes('application/json'))return unknown(source,now);
  const reader=response.body?.getReader();if(!reader)return unknown(source,now);
  let size=0;const decoder=new TextDecoder('utf-8',{fatal:true});let text='';
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>128*1024){await reader.cancel();return unknown(source,now);}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}
  finally{reader.releaseLock();}
  const data:unknown=JSON.parse(text);
  return edition==='personal'?parsePagesStatus(data,now):parseFinanceStatus(data,now);
 }catch{return unknown(source,now);}
}
