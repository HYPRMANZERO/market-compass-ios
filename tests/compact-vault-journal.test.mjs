import test from 'node:test';
import assert from 'node:assert/strict';
import {BLOCK_BYTES} from '../artifacts/market-compass/src/lib/compactVaultBlocks.ts';
import {openCompactJournal} from '../artifacts/market-compass/src/lib/compactVaultJournal.ts';
const password='synthetic-journal-password-only';
const blob=s=>new Blob([s]),map=(...pairs)=>new Map(pairs);
class MemoryBackend{
 head=null;previous=null;store=new Map();failNext=false;lastWrites=0;failCompact=false;
 async state(){return structuredClone({head:this.head,previous:this.previous});}
 async block(id){return structuredClone(this.store.get(id));}
 async commit(expected,next,blocks){
  if((this.head?.id??null)!==expected)return false;
  const staged=new Map(this.store);
  for(const b of blocks){if(staged.has(b.id))throw Error('duplicate block');staged.set(b.id,structuredClone(b));}
  if(this.failNext){this.failNext=false;throw Error('simulated interrupted transaction');}
  this.store=staged;this.previous=this.head;this.head=structuredClone(next);this.lastWrites=blocks.length;return true;
 }
 async compact(expected,previous,keep){
  if(this.head?.id!==expected||(this.previous?.id??null)!==previous)return null;
  const next=new Map([...this.store].filter(([id])=>keep.has(id))),removed=this.store.size-next.size;
  if(this.failCompact){this.failCompact=false;throw Error('simulated interrupted compaction');}
  this.store=next;return removed;
 }
}
async function read(j,name){const parts=[];for await(const b of j.blocks(name))parts.push(b);return new Uint8Array(await new Blob(parts).arrayBuffer());}
const text=(s)=>new TextEncoder().encode(s);
test('record-level incremental changes reuse identical encrypted blocks without exposing plaintext identifiers',async()=>{
 const b=new MemoryBackend(),j=await openCompactJournal(b,password);
 const prefix=new Uint8Array(BLOCK_BYTES).fill(11);
 const a=new Blob([prefix,'old suffix']),next=new Blob([prefix,'new suffix']);
 assert.equal((await j.update(map(['ledger',a],['duplicate',a]))).newBlocks,2);
 assert.equal(b.store.size,2);
 const first=await b.state();const result=await j.update(map(['ledger',next]));
 assert.equal(result.newBlocks,1);assert.equal(result.reusedBlocks,1);assert.equal(b.lastWrites,1);
 assert.deepEqual(await read(j,'ledger'),new Uint8Array(await next.arrayBuffer()));
 assert.deepEqual(await read(j,'duplicate'),new Uint8Array(await a.arrayBuffer()));
 assert.equal((await j.update(map(['ledger',next]))).changed,false);
 assert.equal(b.previous.id,first.head.id);
 assert.ok(!JSON.stringify(b.head).includes('ledger'));
 const recovered=await openCompactJournal(b,password);await recovered.audit();
 assert.deepEqual(recovered.list(),[{name:'duplicate',length:a.size},{name:'ledger',length:next.size}]);
 await assert.rejects(openCompactJournal(b,'wrong'));
});
test('interruption and multi-session compare-and-swap preserve the last successful generation',async()=>{
 const b=new MemoryBackend(),j=await openCompactJournal(b,password);
 await j.update(map(['record',blob('original')]));
 const original=b.head.id,competing=await openCompactJournal(b,password);
 b.failNext=true;await assert.rejects(j.update(map(['record',blob('interrupted')])),/interrupted/);
 assert.equal(b.head.id,original);assert.equal(b.store.size,1);assert.deepEqual(await read(j,'record'),text('original'));
 await j.update(map(['record',blob('committed')]));
 await assert.rejects(competing.update(map(['record',blob('stale overwrite')])),/another session/);
 await assert.rejects(competing.update(map(['record',blob('original')])),/another session/);
 const fresh=await openCompactJournal(b,password);assert.deepEqual(await read(fresh,'record'),text('committed'));
});
test('compaction audits and retains current and previous snapshots; abort leaves all blocks intact',async()=>{
 const b=new MemoryBackend(),j=await openCompactJournal(b,password);
 await j.update(map(['record',blob('generation 1')]));
 await j.update(map(['record',blob('generation 2')]));
 await j.update(map(['record',blob('generation 3')]));
 assert.equal(b.store.size,3);
 b.failCompact=true;await assert.rejects(j.compact(),/interrupted/);assert.equal(b.store.size,3);
 const result=await j.compact();assert.deepEqual(result,{removed:1,retained:2});
 const previous=await openCompactJournal(b,password,'previous');
 assert.equal(previous.readOnly,true);assert.deepEqual(await read(previous,'record'),text('generation 2'));
 await assert.rejects(previous.update(map(['record',blob('overwrite')])),/read-only/);
 await assert.rejects(previous.compact(),/read-only/);
 assert.deepEqual(await read(j,'record'),text('generation 3'));
});
test('corruption blocks reuse and compaction; previous generation remains independently recoverable',async()=>{
 const b=new MemoryBackend(),j=await openCompactJournal(b,password);
 await j.update(map(['record',blob('first')]));
 await j.update(map(['record',blob('second')]));
 const entries=[...b.store.values()];entries[1].cipher[0]^=1;
 await assert.rejects(j.audit());await assert.rejects(j.update(map(['copy',blob('second')])));await assert.rejects(j.compact());
 assert.equal(b.store.size,2);
 const previous=await openCompactJournal(b,password,'previous');assert.deepEqual(await read(previous,'record'),text('first'));
 b.head.cipher[0]^=1;await assert.rejects(openCompactJournal(b,password));
 const recovery=await openCompactJournal(b,password,'previous');await recovery.audit();
});
test('explicit deletion, empty records and closed sessions are handled safely',async()=>{
 const b=new MemoryBackend(),j=await openCompactJournal(b,password);
 await j.update(map(['zero',new Blob([])],['one',blob('one')]));
 assert.deepEqual(await read(j,'zero'),new Uint8Array());
 await assert.rejects(j.update(map(['__proto__',blob('invalid')])));
 await assert.rejects(j.update(map(['one',undefined])));
 await j.update(map(['one',null]));
 assert.deepEqual(j.list(),[{name:'zero',length:0}]);
 const previous=await openCompactJournal(b,password,'previous');
 assert.deepEqual(await read(previous,'one'),text('one'));
 j.close();assert.throws(()=>j.list(),/closed/);await assert.rejects(j.update(map(['zero',null])),/closed/);
});

test('read cache reduces repeat reads, pressure evicts it, audit still reads storage',async()=>{
 const b=new MemoryBackend(),j=await openCompactJournal(b,password,'current',{memoryGiB:2,logicalProcessors:2});
 let reads=0;const original=b.block.bind(b);b.block=async id=>{reads++;return original(id);};
 await j.update(map(['ledger',blob('cached-record')]));
 assert.deepEqual(await read(j,'ledger'),text('cached-record'));assert.equal(reads,1);
 assert.deepEqual(await read(j,'ledger'),text('cached-record'));assert.equal(reads,1);
 assert.equal(j.resourceStats().cache.blocks,1);
 j.setResourceHints({hidden:true});assert.equal(j.resourceStats().cache.bytes,0);
 await read(j,'ledger');assert.equal(reads,2);assert.equal(j.resourceStats().cache.bytes,0);
 j.setResourceHints({memoryGiB:2,logicalProcessors:2});await read(j,'ledger');assert.equal(reads,3);
 [...b.store.values()][0].cipher[0]^=1;
 await assert.rejects(j.audit());assert.equal(reads,4);
 j.close();assert.throws(()=>j.resourceStats());
});
