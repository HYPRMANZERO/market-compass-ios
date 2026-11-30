/** Actual browser IndexedDB gate, synthetic-only, isolated loopback origin. */
import http from 'node:http';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const code=stripTypeScriptTypes(readFileSync(new URL('../artifacts/market-compass/src/lib/localVault.ts',import.meta.url),'utf8'));
const html=`<!doctype html><meta charset="utf-8"><body>RUNNING<script type="module">
import {encryptWorkspace,decryptWorkspace,writeVault,readVault,commitEnrollmentVault,readEnrollmentRecovery,sameVaultRecord} from '/vault.js';
const assert=(v,m)=>{if(!v)throw Error(m)};
const tests=[];
try{
 const old=await encryptWorkspace({financeOutbox:{version:1,changes:[{id:'synthetic'}],needsReconciliation:false},personalTasks:['synthetic']},'synthetic fixture');
 const next=await encryptWorkspace({financeOutbox:{version:1,changes:[],needsReconciliation:false},personalTasks:['synthetic']},'synthetic fixture');
 await writeVault(old);
 assert(!await commitEnrollmentVault(next,old,()=>true),'wrong CAS must fail');
 assert(sameVaultRecord(await readVault(),old)&&await readEnrollmentRecovery()===null,'CAS left evidence');
 tests.push('stale CAS preserves workspace');
 assert(!await commitEnrollmentVault(old,next,()=>false),'closed session must fail');
 tests.push('inactive session rejected');
 const nativePut=IDBObjectStore.prototype.put;
 IDBObjectStore.prototype.put=function(...args){if(args[1]==='workspace')throw Error('synthetic write failure');return nativePut.apply(this,args)};
 let aborted=false;
 try{await commitEnrollmentVault(old,next,()=>true)}catch{aborted=true}finally{IDBObjectStore.prototype.put=nativePut}
 assert(aborted&&sameVaultRecord(await readVault(),old)&&await readEnrollmentRecovery()===null,'rollback failed');
 tests.push('transaction abort rolls back recovery and workspace');
 assert(await commitEnrollmentVault(old,next,()=>true),'atomic success failed');
 assert(sameVaultRecord(await readVault(),next)&&sameVaultRecord(await readEnrollmentRecovery(),old),'durable originals missing');
 const plain=await decryptWorkspace(await readEnrollmentRecovery(),'synthetic fixture');
 assert(plain.financeOutbox.changes.length===1,'original journal missing');
 tests.push('encrypted original and new workspace committed together');
 assert(!await commitEnrollmentVault(next,old,()=>true),'recovery overwrite accepted');
 assert(sameVaultRecord(await readVault(),next)&&sameVaultRecord(await readEnrollmentRecovery(),old),'replay changed data');
 tests.push('existing recovery blocks overwrite');
 document.body.textContent='PASS '+JSON.stringify(tests);
 await fetch('/result',{method:'POST',body:JSON.stringify({status:'PASS',tests})});
}catch(e){document.body.textContent='FAIL '+e.message;await fetch('/result',{method:'POST',body:JSON.stringify({status:'FAIL',error:e.message,tests})})}
</script></body>`;

const browser=[process.env.MC_TEST_BROWSER,'/usr/bin/google-chrome','/usr/bin/chromium','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>p&&existsSync(p));
assert.ok(browser,'Chromium executable required');
const profile=await mkdtemp(path.join(tmpdir(),'mc-enrollment-indexeddb-'));
const token=randomUUID();
const resultPath='/result-'+token;
let resolveResult,rejectResult;
const result=new Promise((resolve,reject)=>{resolveResult=resolve;rejectResult=reject;});
const server=http.createServer((req,res)=>{
 const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
 if(req.url==='/vault.js'&&req.method==='GET'){res.writeHead(200,{...headers,'Content-Type':'text/javascript'});res.end(code);}
 else if(req.url===resultPath&&req.method==='POST'){
  let s='';req.on('data',c=>{s+=c;if(s.length>8192)req.destroy();});
  req.on('end',()=>{try{const parsed=JSON.parse(s);res.writeHead(200,headers);res.end('ok');resolveResult(parsed);}catch(e){rejectResult(e);res.destroy();}});
 }else if(req.url==='/'&&req.method==='GET'){res.writeHead(200,{...headers,'Content-Type':'text/html'});res.end(html.replaceAll("'/result'","'"+resultPath+"'"));}
 else{res.writeHead(404,headers);res.end();}
});
let child,timer;
try{
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const url='http://127.0.0.1:'+server.address().port+'/';
 child=spawn(browser,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking','--user-data-dir='+profile,url],{stdio:['ignore','ignore','pipe'],windowsHide:true});
 let diagnostics='';child.stderr.on('data',chunk=>{diagnostics=(diagnostics+chunk.toString()).slice(-4000);});
 child.once('error',rejectResult);
 child.once('exit',code=>rejectResult(Error('Browser exited before test result: '+code+' '+diagnostics)));
 timer=setTimeout(()=>rejectResult(Error('Browser gate timed out: '+diagnostics)),30000);
 const outcome=await result;
 assert.equal(outcome.status,'PASS',JSON.stringify(outcome));
 assert.equal(outcome.tests.length,5);
 console.log(JSON.stringify(outcome,null,2));
}finally{
 clearTimeout(timer);
 if(child?.pid){if(process.platform==='win32')spawnSync('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore',timeout:5000});else child.kill('SIGTERM');}
 server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
}
