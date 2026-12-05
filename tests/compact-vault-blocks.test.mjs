import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {packBlockArchive,openBlockArchive,BLOCK_BYTES,MAX_ARCHIVE_BYTES,MAX_RANGE_BYTES} from '../artifacts/market-compass/src/lib/compactVaultBlocks.ts';
const password='synthetic-test-password-only';
const headerLength=40;
const patterned=Uint8Array.from({length:BLOCK_BYTES*2+91},(_,i)=>i%251);
test('lossless mixed blocks, random access, bounded reads and full restore',async()=>{
 const data=new Uint8Array(BLOCK_BYTES*2+91);data.set(patterned.subarray(0,BLOCK_BYTES));data.set(randomBytes(BLOCK_BYTES),BLOCK_BYTES);data.set(patterned.subarray(BLOCK_BYTES*2),BLOCK_BYTES*2);
 const archive=await packBlockArchive(new Blob([data]),password);
 assert.ok(archive.size<data.length);
 const reads=[];
 class TrackedBlob extends Blob{slice(start,end,type){reads.push([start,end]);return super.slice(start,end,type)}}
 const r=await openBlockArchive(new TrackedBlob([archive]),password);
 assert.equal(r.blockCount,3);assert.equal(r.plainBytes,data.length);assert.equal(reads.length,2);
 assert.deepEqual(await r.readRange(BLOCK_BYTES-13,28),data.slice(BLOCK_BYTES-13,BLOCK_BYTES+15));assert.equal(reads.length,4);
 assert.deepEqual(await r.readRange(data.length,0),new Uint8Array());
 assert.deepEqual(await r.readBlock(2),data.slice(BLOCK_BYTES*2));
 const restored=[];for await(const b of r.blocks())restored.push(b);
 assert.deepEqual(new Uint8Array(await new Blob(restored).arrayBuffer()),data);
 await assert.rejects(r.readRange(-1,1));await assert.rejects(r.readRange(data.length,1));await assert.rejects(r.readRange(0,MAX_RANGE_BYTES+1));await assert.rejects(r.readBlock(3));
});
test('empty, tiny and incompressible sources do not inflate payload through gzip',async()=>{
 for(const data of [new Uint8Array(),Uint8Array.of(9,8,7),new Uint8Array(randomBytes(8192))]){
  const a=await packBlockArchive(new Blob([data]),password),r=await openBlockArchive(a,password);
  assert.deepEqual(await r.readRange(0,data.length),data);
  assert.ok(a.size-data.length<256);
 }
});
test('wrong password, manifest alteration, truncation, trailing bytes, block damage fail closed',async()=>{
 const a=await packBlockArchive(new Blob([patterned]),password),bytes=new Uint8Array(await a.arrayBuffer());
 await assert.rejects(openBlockArchive(a,'wrong'));
 const bad=bytes.slice();bad[headerLength+1]^=1;await assert.rejects(openBlockArchive(new Blob([bad]),password));
 await assert.rejects(openBlockArchive(a.slice(0,-1),password));await assert.rejects(openBlockArchive(new Blob([a,new Uint8Array(1)]),password));
 const block=bytes.slice();block[block.length-1]^=1;
 const r=await openBlockArchive(new Blob([block]),password);
 assert.deepEqual(await r.readBlock(0),patterned.slice(0,BLOCK_BYTES));await assert.rejects(r.readBlock(2));
});
test('encrypted blocks are bound to their archive and index, and archives use fresh salts',async()=>{
 const data=new Uint8Array(BLOCK_BYTES*2);data.set(randomBytes(data.length));
 const a=await packBlockArchive(new Blob([data]),password),b=await packBlockArchive(new Blob([data]),password);
 const x=new Uint8Array(await a.arrayBuffer()),y=new Uint8Array(await b.arrayBuffer());
 assert.notDeepEqual(x.slice(8,24),y.slice(8,24));
 const start=headerLength+new DataView(x.buffer).getUint32(36),len=12+BLOCK_BYTES+16;
 const swap=x.slice();swap.set(x.slice(start+len,start+2*len),start);swap.set(x.slice(start,start+len),start+len);
 const r=await openBlockArchive(new Blob([swap]),password);await assert.rejects(r.readBlock(0));await assert.rejects(r.readBlock(1));
});
test('synthetic benchmark reports real measurements without asserting hardware-independent speed',async()=>{
 const line=JSON.stringify({date:'2026-01-01',category:'transport',amount:150,reference:'synthetic-record'})+'\n';
 const data=new TextEncoder().encode(line.repeat(24000));
 const t=performance.now(),a=await packBlockArchive(new Blob([data]),password),packedMs=performance.now()-t;
 const r=await openBlockArchive(a,password),s=performance.now(),offset=BLOCK_BYTES+31;
 assert.deepEqual(await r.readRange(offset,4096),data.slice(offset,offset+4096));
 console.log(JSON.stringify({synthetic:true,originalBytes:data.length,archiveBytes:a.size,packMs:Math.round(packedMs),rangeReadMs:Math.round((performance.now()-s)*100)/100,rangeBytes:4096}));
});
