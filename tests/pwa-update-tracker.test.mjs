import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const build='1234567890abcdef',scope='https://example.test/compass/',paths=['./index.html','./assets/main.js','./assets/main.css'];
const source=(await readFile(new URL('../artifacts/market-compass/public/sw.js',import.meta.url),'utf8')).replaceAll('__BUILD_ID__',build).replace('__PRECACHE_JSON__',JSON.stringify(paths));
function fixture({bad=false,windows=1,wrongBuild=false}={}){
 const handlers=new Map(),messages=[],cached=new Map(),old=new Map();let skip=0,claimed=0,deletes=0;
 const clients=Array.from({length:windows},(_,i)=>({id:String(i),url:scope,postMessage:p=>messages.push(p)}));
 const cache={addAll:async urls=>{for(const u of urls)cached.set(u,new Response(u.endsWith('index.html')?'<meta name="mc-build" content="'+(wrongBuild?'bad':build)+'">':u.endsWith('.js')?'console.log(1)':'body{}',{headers:{'Content-Type':u.endsWith('.js')?(bad?'text/html':'application/javascript'):u.endsWith('.css')?'text/css':'text/html'}}));},match:async req=>cached.get(typeof req==='string'?req:req.url)?.clone(),put:async(req,response)=>cached.set(typeof req==='string'?req:req.url,response)};
 const caches={open:async()=>cache,match:async req=>old.get(req.url),delete:async()=>{deletes++;}};
 const self={registration:{scope},clients:{matchAll:async()=>clients,claim:async()=>{claimed++;}},skipWaiting:async()=>{skip++;},addEventListener:(name,fn)=>handlers.set(name,fn)};
 vm.runInNewContext(source,{self,caches,URL,Response,fetch:async()=>{throw Error('offline')}});
 async function emit(name,extra={}){let pending;handlers.get(name)({...extra,waitUntil:p=>{pending=p;}});await pending;}
 const reply=[];const apply=()=>emit('message',{data:{type:'MC_UPDATE_APPLY',build},source:clients[0],ports:[{postMessage:x=>reply.push(x)}]});
 return {emit,apply,messages,reply,counts:()=>({skip,claimed,deletes})};
}
test('verified installation reports real stages and does not force activation',async()=>{
 const f=fixture();await f.emit('install');
 assert.deepEqual(f.messages.map(x=>x.phase),['downloading','verifying','waiting']);
 assert.equal(f.messages[0].done,0);assert.equal(f.messages[2].done,paths.length);
 assert.equal(f.counts().skip,0);
 await f.apply();assert.equal(f.reply[0].ok,true);assert.equal(f.counts().skip,1);
 await f.emit('activate');assert.equal(f.counts().claimed,1);assert.equal(f.counts().deletes,0);assert.equal(f.messages.at(-1).phase,'active');
});
test('other open windows block explicit activation',async()=>{
 const f=fixture({windows:2});await f.emit('install');await f.apply();
 assert.equal(f.reply[0].ok,false);assert.equal(f.counts().skip,0);
});
test('wrong build identity or HTML in a script rejects installation',async()=>{
 for(const options of [{bad:true},{wrongBuild:true}]){
  const f=fixture(options);await assert.rejects(f.emit('install'));assert.equal(f.messages.at(-1).phase,'failed');assert.equal(f.counts().skip,0);assert.equal(f.counts().deletes,0);
 }
});
