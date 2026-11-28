import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptWorkspace, decryptWorkspace, validateRecord, MAX_VAULT_PLAIN_BYTES } from '../artifacts/market-compass/src/lib/localVault.ts';

const password='synthetic-only-vault-test';
test('version 2 compressed workspace round trip and tampered declared size',async()=>{
  const workspace={entries:Array.from({length:300},(_,i)=>({id:i,description:'Synthetic merchant repeated',amount:123.45}))};
  const record=await encryptWorkspace(workspace,password);
  assert.equal(record.compression,'gzip');
  assert.deepEqual(await decryptWorkspace(record,password),workspace);
  // Authenticated ciphertext is unchanged; dishonest size must stop expansion.
  await assert.rejects(decryptWorkspace({...record,originalBytes:8},password),/Incorrect password or damaged/);
  await assert.rejects(decryptWorkspace({...record,originalBytes:record.originalBytes+1},password),/Incorrect password or damaged/);
  await assert.rejects(decryptWorkspace(record,'wrong password'),/Incorrect password or damaged/);
  const legacy={...record,version:1}; delete legacy.originalBytes; delete legacy.packedBytes;
  assert.deepEqual(await decryptWorkspace(legacy,password),workspace);
});
test('reject impossible metadata before deriving key',async()=>{
  const record=await encryptWorkspace({ok:true},password);
  assert.throws(()=>validateRecord({...record,originalBytes:MAX_VAULT_PLAIN_BYTES+1}),/Invalid compression metadata/);
  assert.throws(()=>validateRecord({...record,salt:'x'}),/Invalid or oversized vault metadata/);
  assert.throws(()=>validateRecord({...record,iv:'x'}),/Invalid or oversized vault metadata/);
});
test('raw fallback on browsers without gzip encoder',async()=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'CompressionStream');
  try {
    Object.defineProperty(globalThis,'CompressionStream',{value:undefined,configurable:true});
    const value={hello:'synthetic'};
    const record=await encryptWorkspace(value,password);
    assert.equal(record.compression,'none');
    assert.equal(record.originalBytes,record.packedBytes);
    assert.deepEqual(await decryptWorkspace(record,password),value);
    assert.throws(()=>validateRecord({...record,packedBytes:record.packedBytes+1}),/Invalid compression metadata/);
  } finally {
    if(descriptor)Object.defineProperty(globalThis,'CompressionStream',descriptor);
    else delete globalThis.CompressionStream;
  }
});
