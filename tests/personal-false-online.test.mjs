import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../artifacts/market-compass/public/sw.js',import.meta.url),'utf8');
const base='https://example.test/compass/';
function worker({policy='offline-first',cached=true,network=()=>new Promise(()=>{}),fastTimeout=false}={}){
  const listeners=new Map();let requests=0;
  const shell=new Response('installed shell');
  const ctx={URL,Response,AbortController,Promise,Set,
    setTimeout:fastTimeout?((fn)=>setTimeout(fn,5)):setTimeout,clearTimeout,
    fetch:(...args)=>{requests++;return network(...args)},
    caches:{open:async()=>({match:async key=>cached&&((typeof key==='string'?key:key.url)===base+'index.html')?shell:undefined})},
    self:{registration:{scope:base},addEventListener:(name,fn)=>listeners.set(name,fn)}};
  vm.runInNewContext(source.replace('__PRECACHE_JSON__','["./index.html","./assets/main.js"]').replaceAll('__BUILD_ID__','test').replace('__NAVIGATION_POLICY__',policy),ctx);
  return {get requests(){return requests},navigate:(path,headers=new Headers())=>{
    let result;listeners.get('fetch')({request:{url:new URL(path,base).href,method:'GET',mode:'navigate',headers},respondWith:p=>{result=p}});
    return result;
  }};
}
test('installed Personal opens without touching hanging cellular network',async()=>{
  const w=worker();const result=await w.navigate('./');
  assert.equal(await result.text(),'installed shell');assert.equal(w.requests,0);
});
test('Personal app route and query use same installed release',async()=>{
  const w=worker();assert.equal(await (await w.navigate('assistant?resume=1')).text(),'installed shell');assert.equal(w.requests,0);
});
test('cold startup uses healthy network',async()=>{
  const w=worker({cached:false,network:async()=>new Response('live shell')});assert.equal(await (await w.navigate('./')).text(),'live shell');assert.equal(w.requests,1);
});
test('cold startup times out visibly when mobile data is black-holed',async()=>{
  const w=worker({cached:false,fastTimeout:true});assert.equal((await w.navigate('./')).status,503);assert.equal(w.requests,1);
});
test('gateway edition remains network-first',async()=>{
  const w=worker({policy:'network-first',network:async()=>new Response('gateway login',{status:401})});assert.equal((await w.navigate('./')).status,401);assert.equal(w.requests,1);
});
test('gateway edition still falls back to installed shell after genuine network failure',async()=>{
  const w=worker({policy:'network-first',network:async()=>{throw Error('offline')}});assert.equal(await (await w.navigate('./')).text(),'installed shell');assert.equal(w.requests,1);
});
test('API, auth, authenticated requests and outside origin bypass service worker',()=>{
  const w=worker();for(const p of ['api/private','auth/callback','https://other.test/'])assert.equal(w.navigate(p),undefined);
  assert.equal(w.navigate('./',new Headers({Authorization:'Bearer test'})),undefined);assert.equal(w.requests,0);
});
test('non-app documents preserve live navigation',async()=>{
  const w=worker({network:async()=>new Response('preview')});assert.equal(await (await w.navigate('ionic-preview.html')).text(),'preview');assert.equal(w.requests,1);
});
