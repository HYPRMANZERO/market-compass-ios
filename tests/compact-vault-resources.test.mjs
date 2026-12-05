import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseResourceBudget,createBlockCache,cooperativeWork,MIB} from '../artifacts/market-compass/src/lib/compactVaultResources.ts';
test('unknown and constrained hardware retain identical capabilities within smaller cache budgets',()=>{
 assert.equal(chooseResourceBudget().cacheBytes,512*1024);
 assert.equal(chooseResourceBudget({memoryGiB:2,logicalProcessors:2}).profile,'constrained');
 assert.equal(chooseResourceBudget({memoryGiB:6,logicalProcessors:4}).cacheBytes,2*MIB);
 assert.equal(chooseResourceBudget({memoryGiB:16,logicalProcessors:8}).cacheBytes,4*MIB);
 for(const extra of [{hidden:true},{underPressure:true}]){
  const b=chooseResourceBudget({memoryGiB:16,logicalProcessors:8,...extra});
  assert.equal(b.cacheBytes,0);assert.equal(b.allowBackgroundWork,false);assert.equal(b.maxConcurrent,1);
 }
 assert.equal(chooseResourceBudget({memoryGiB:16,logicalProcessors:8,saveData:true}).profile,'constrained');
 assert.equal(chooseResourceBudget({memoryGiB:Infinity,logicalProcessors:-1}).profile,'constrained');
});
test('LRU bound, defensive copies, shrink and close',()=>{
 const c=createBlockCache(6),x=Uint8Array.of(1,2,3);
 c.put('a',x);x[0]=9;c.put('b',Uint8Array.of(4,5,6));
 const a=c.get('a');assert.deepEqual(a,Uint8Array.of(1,2,3));a[0]=8;
 c.put('c',Uint8Array.of(7,8,9));assert.equal(c.get('b'),undefined);
 assert.deepEqual(c.get('a'),Uint8Array.of(1,2,3));assert.equal(c.stats().bytes,6);
 c.resize(0);assert.deepEqual(c.stats(),{bytes:0,blocks:0,limit:0});
 c.put('d',x);assert.equal(c.get('d'),undefined);
 c.resize(3);c.put('z',new Uint8Array(4));assert.equal(c.stats().bytes,0);
 assert.throws(()=>c.resize(5*MIB));c.close();assert.throws(()=>c.get('a'));
});
test('cooperative checkpoints respect cancellation',async()=>{
 const controller=new AbortController(),checkpoint=cooperativeWork(chooseResourceBudget(),controller.signal);
 await checkpoint();controller.abort();await assert.rejects(checkpoint(),{name:'AbortError'});
});
