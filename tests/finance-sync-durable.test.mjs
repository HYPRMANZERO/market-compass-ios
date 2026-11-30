import test from 'node:test';
import assert from 'node:assert/strict';
import {runDurableFinanceSyncStep} from '../artifacts/market-compass/src/lib/financeSyncDurable.ts';
import {encryptWorkspace,decryptWorkspace,sameVaultRecord} from '../artifacts/market-compass/src/lib/localVault.ts';
import {captureFinanceChange,emptyFinanceOutbox} from '../artifacts/market-compass/src/lib/financeOutbox.ts';
import {enrollMatchingBaseline} from '../artifacts/market-compass/src/lib/financeSyncState.ts';
const password='synthetic durable sync passphrase',authorityId='a'.repeat(32),at='2026-11-30T08:00:00.000Z';
const row={id:'row1',date:'2026-11-26',recordedAt:at,kind:'expense',category:'other',description:'Synthetic local expense',paidVia:'Test',amount:12,currency:'ZAR'};
const receipt=op=>({operationId:op.operationId,authorityId:op.authorityId,revision:op.baseRevision+1,count:1,status:'committed'});
async function fixture(){
 const empty={currency:'ZAR',accounts:[],expenseEntries:[],financeOutbox:emptyFinanceOutbox(),personalTasks:[{text:'private synthetic task'}]};
 const base=enrollMatchingBaseline(empty,{authorityId,revision:0,rows:[],accounts:[]},true);
 let record=await encryptWorkspace(captureFinanceChange(base,{...base,expenseEntries:[row]},'op1',at),password);
 const storage={read:async()=>structuredClone(record),compareAndSwap:async(expected,next)=>{
  if(!sameVaultRecord(expected,record))return false;
  record=structuredClone(next);return true;
 }};
 return {storage,read:()=>decryptWorkspace(record,password),replace:async fn=>{record=await encryptWorkspace(fn(await decryptWorkspace(record,password)),password)}};
}
const run=(storage,send,isActive=()=>true)=>runDurableFinanceSyncStep({password,storage,send,isActive});
test('send occurs only after encrypted prepared operation is committed, success only after receipt commit',async()=>{
 const f=await fixture();
 const result=await run(f.storage,async op=>{
  const saved=await f.read();assert.deepEqual(saved.financeSync.prepared,op);
  assert.equal(saved.financeOutbox.changes.length,1);
  return receipt(op);
 });
 assert.deepEqual(result,{status:'acknowledged',revision:1});
 const saved=await f.read();assert.equal(saved.financeOutbox.changes.length,0);assert.equal(saved.financeSync.prepared,null);
 assert.deepEqual(saved.expenseEntries,[row]);assert.equal(saved.personalTasks[0].text,'private synthetic task');
 assert.deepEqual(await run(f.storage,async()=>assert.fail('idle must not transmit')),{status:'idle',revision:1});
});
test('failed prepare write never sends and never removes the original batch',async()=>{
 const f=await fixture();
 await assert.rejects(run({...f.storage,compareAndSwap:async()=>false},async()=>assert.fail('must not send')),/changed before send/);
 const saved=await f.read();assert.equal(saved.financeOutbox.changes.length,1);assert.equal(saved.financeSync.prepared,null);
});
test('lost response or failed receipt commit retries exact encrypted operation after restart',async()=>{
 const f=await fixture();let first;
 await assert.rejects(run(f.storage,async op=>{first=op;throw Error('lost response');}));
 assert.deepEqual((await f.read()).financeSync.prepared,first);
 await assert.rejects(run({...f.storage,compareAndSwap:async()=>false},async op=>{assert.deepEqual(op,first);return {...receipt(op),status:'replayed'};}),/Acknowledgement not saved/);
 assert.deepEqual((await f.read()).financeSync.prepared,first);
 await run(f.storage,async op=>{assert.deepEqual(op,first);return {...receipt(op),status:'replayed'};});
 assert.equal((await f.read()).financeOutbox.changes.length,0);
});
test('a newer local edit while request is in flight remains queued',async()=>{
 const f=await fixture();
 await run(f.storage,async op=>{
  await f.replace(old=>captureFinanceChange(old,{...old,expenseEntries:[...old.expenseEntries,{...row,id:'row2',amount:15}]},'op2',at));
  return receipt(op);
 });
 const saved=await f.read();
 assert.equal(saved.expenseEntries.length,2);assert.deepEqual(saved.financeOutbox.changes.map(x=>x.id),['op2']);
});
test('lock or session replacement after transmission preserves replay evidence',async()=>{
 const f=await fixture();let active=true;
 await assert.rejects(run(f.storage,async op=>{active=false;return receipt(op);},()=>active),/session ended/);
 const saved=await f.read();assert.equal(saved.financeOutbox.changes.length,1);assert.equal(saved.financeSync.prepared.operationId,'op1');
});
test('complete encrypted record comparison rejects same timestamp with different ciphertext',async()=>{
 const a=await encryptWorkspace({example:'one'},password);
 const b=await encryptWorkspace({example:'two'},password);
 assert.equal(sameVaultRecord(a,structuredClone(a)),true);
 assert.equal(sameVaultRecord(a,{...b,updatedAt:a.updatedAt}),false);
 assert.equal(sameVaultRecord(a,null),false);
});
