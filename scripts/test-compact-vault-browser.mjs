// Test only: starts an ephemeral localhost server, serves compiled isolated
// modules, and drives installed Chromium using its DevTools protocol. No live
// workspace, browser profile, credentials or production URL is opened.
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const temp=await mkdtemp(join(tmpdir(),'cv-browser-'));
const port=9222;
const namespace='ci-'+randomUUID();
const bundle=await readFile(resolve(process.argv[2]),'utf8');
const browser=process.env.CV_BROWSER;
if(!browser)throw Error('CV_BROWSER executable required');
let child,ws;
const server=createServer((req,res)=>{
 if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><title>CompactVault synthetic test</title><script type="module">import {runBrowserTest} from "/test.js"; try { window.cvResult = await runBrowserTest('+JSON.stringify(namespace)+'); } catch(e) { window.cvResult = {passed:false,error:String(e)}; }</script>');}
 else if(req.url==='/test.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle);}
 else{res.writeHead(404);res.end();}
});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try{
 await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
 const origin='http://127.0.0.1:'+server.address().port;
 child=spawn(browser,['--headless','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1','--user-data-dir='+temp,origin],{stdio:'ignore'});
 let target;
 for(let i=0;i<100;i++){
  try{const list=await (await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(1000)})).json();target=list.find(x=>x.type==='page'&&x.url===origin+'/');if(target)break;}catch{}
  await sleep(200);
 }
 if(!target)throw Error('Chromium test page unavailable');
 ws=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
 let seq=0;
 const pending=new Map();
 ws.addEventListener('message',e=>{const msg=JSON.parse(e.data);if(!msg.id)return;const p=pending.get(msg.id);if(p){pending.delete(msg.id);msg.error?p.reject(Error(JSON.stringify(msg.error))):p.resolve(msg.result);}});
 function call(method,params){return new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});}
 let result;
 for(let i=0;i<300;i++){
  const reply=await call('Runtime.evaluate',{expression:'globalThis.cvResult ?? null',returnByValue:true});
  if(reply.result.value!==null&&reply.result.value!==undefined){result=reply.result.value;break;}
  await sleep(200);
 }
 if(!result)throw Error('Browser test did not finish');
 assert.equal(result.passed,true,JSON.stringify(result));
 console.log(JSON.stringify(result));
}finally{
 ws?.close();child?.kill();await new Promise(r=>server.close(r));await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
}
