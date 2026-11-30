import test from 'node:test';
import assert from 'node:assert/strict';
import {runFinanceSessionStep} from '../artifacts/market-compass/src/lib/financeSyncSession.ts';
import {enrollMatchingBaseline} from '../artifacts/market-compass/src/lib/financeSyncState.ts';
import {captureFinanceChange,emptyFinanceOutbox} from '../artifacts/market-compass/src/lib/financeOutbox.ts';
const authorityId='a'.repeat(32),createdAt='2026-11-30T08:00:00.000Z';
const row={id:'r1',date:'2026-11-26',recordedAt:createdAt,kind:'expense',category:'other',description:'Synthetic item',paidVia:'Test',amount:12,currency:'ZAR'};
const receipt=op=>({operationId:op.operationId,authorityId,revision:op.baseRevision+1,count:1,status:'committed'});
function fixture(){
 const initial=enrollMatchingBaseline({currency:'ZAR',expenseEntries:[],accounts:[],financeOutbox:emptyFinanceOutbox(),personalTasks:[]},{authorityId,revision:0,rows:[],accounts:[]},true);
 let current=captureFinanceChange(initial,{...initial,expenseEntries:[row]},'op1',createdAt),saved=current,active=true;
 const events=[];
 const session={current:()=>current,isActive:()=>active,
  verifySaved:async expected=>{events.push('verify');assert.equal(saved,expected);},
  commit:async(expected,next)=>{assert.equal(current,expected);current=next;saved=next;events.push('commit');}};
 return {session,events,read:()=>current,saved:()=>saved,close:()=>{active=false;},edit:fn=>{current=fn(current);},save:()=>{saved=current;}};
}
test('session sender saves exact prepared body and receipt through app coordinator',async()=>{
 const f=fixture();
 const result=await runFinanceSessionStep({...f.session,send:async op=>{
  f.events.push('send');assert.deepEqual(f.saved().financeSync.prepared,op);return receipt(op);
 }});
 assert.deepEqual(result,{status:'acknowledged',revision:1});
 assert.deepEqual(f.events,['verify','commit','verify','send','commit']);
 assert.equal(f.saved().financeOutbox.changes.length,0);
 assert.deepEqual(f.saved().expenseEntries,[row]);
});
test('unsaved initial state and failed prepare commit never transmit',async()=>{
 const f=fixture();f.edit(old=>({...old,personalTasks:[{text:'unsaved'}]}));
 await assert.rejects(runFinanceSessionStep({...f.session,send:async()=>assert.fail('must not transmit')}));
 f.save();
 await assert.rejects(runFinanceSessionStep({...f.session,commit:async()=>{throw Error('save failed');},send:async()=>assert.fail('must not transmit')}),/save failed/);
 assert.equal(f.read().financeOutbox.changes.length,1);
});
test('lost reply preserves saved operation, retry does not regenerate it',async()=>{
 const f=fixture();let original;
 await assert.rejects(runFinanceSessionStep({...f.session,send:async op=>{original=op;throw Error('lost');}}));
 assert.deepEqual(f.saved().financeSync.prepared,original);
 await runFinanceSessionStep({...f.session,send:async op=>{assert.deepEqual(op,original);return {...receipt(op),status:'replayed'};}});
 assert.equal(f.saved().financeOutbox.changes.length,0);
});
test('receipt preserves edits made while network is active',async()=>{
 const f=fixture();
 await runFinanceSessionStep({...f.session,send:async op=>{
  f.edit(old=>captureFinanceChange(old,{...old,expenseEntries:[...old.expenseEntries,{...row,id:'r2',amount:13}],personalTasks:[{text:'local only'}]},'op2',createdAt));
  return receipt(op);
 }});
 assert.equal(f.saved().expenseEntries.length,2);
 assert.deepEqual(f.saved().financeOutbox.changes.map(x=>x.id),['op2']);
 assert.equal(f.saved().personalTasks[0].text,'local only');
});
test('session closure and failed acknowledgment save do not report success',async()=>{
 const f=fixture();
 await assert.rejects(runFinanceSessionStep({...f.session,send:async op=>{f.close();return receipt(op);}}),/session ended/);
 assert.equal(f.saved().financeOutbox.changes.length,1);
 const g=fixture(),commit=g.session.commit;
 await assert.rejects(runFinanceSessionStep({...g.session,commit:async(expected,next)=>{
  if(next.financeSync.prepared===null)throw Error('ack save failed');await commit(expected,next);
 },send:async op=>receipt(op)}),/ack save failed/);
 assert.equal(g.saved().financeOutbox.changes.length,1);
});

import {runFinanceRefresh,prepareFinanceRefresh} from '../artifacts/market-compass/src/lib/financeSyncPull.ts';
const remoteAccount={id:'loan1',name:'Synthetic loan',balance:'100',apr:'5',minimumPayment:'10'};
const snapshot={authorityId,revision:2,rows:[{...row,amount:15},{...row,id:'r2',amount:13}],accounts:[remoteAccount]};
function refreshFixture(){
 const f=fixture();
 f.edit(old=>({...old,financeOutbox:emptyFinanceOutbox(),financeSync:{...old.financeSync,revision:1},personalTasks:[{text:'local only'}]}));f.save();
 const status={authorityId,revision:2,rowCount:2,accountCount:1};
 const client={status:async()=>status,pull:async()=>snapshot};
 return {...f,status,client,options:{...f.session,client}};
}
test('remote refresh commits a complete newer revision without echoing remote changes into queue',async()=>{
 const f=refreshFixture(),prior=f.read();
 assert.deepEqual(await runFinanceRefresh(f.options),{status:'refreshed',revision:2});
 assert.deepEqual(f.saved().expenseEntries,snapshot.rows);assert.deepEqual(f.saved().accounts,snapshot.accounts);
 assert.deepEqual(f.saved().personalTasks,prior.personalTasks);assert.deepEqual(f.saved().financeOutbox,prior.financeOutbox);
 assert.equal(f.saved().financeSync.revision,2);assert.equal(prior.expenseEntries[0].amount,12);
 assert.deepEqual(f.events,['verify','verify','commit']);
});
test('unchanged revision avoids downloading financial records',async()=>{
 const f=refreshFixture();
 const result=await runFinanceRefresh({...f.options,client:{status:async()=>({authorityId,revision:1,rowCount:1,accountCount:0}),pull:async()=>assert.fail('no pull required')}});
 assert.deepEqual(result,{status:'unchanged',revision:1});assert.deepEqual(f.events,['verify']);
});
test('pending, prepared, malformed or currency-review workspace blocks refresh before network',async()=>{
 for(const patch of [{financeOutbox:fixture().read().financeOutbox},{financeOutbox:{version:9}},{currencyReviewRequired:true},{currency:'USD'},{financeSync:{version:1,authorityId,revision:1,prepared:{}}}]){
  const f=refreshFixture();f.edit(old=>({...old,...patch}));f.save();
  await assert.rejects(runFinanceRefresh({...f.options,client:{status:async()=>assert.fail('no network'),pull:async()=>assert.fail('no network')}}));
  assert.ok(!f.events.includes('commit'));
 }
});
test('remote deletion, duplicate IDs and orphan account links are blocked without replacing local rows',()=>{
 const f=refreshFixture(),old=f.read();
 for(const remote of [{...snapshot,rows:[snapshot.rows[1]]},{...snapshot,rows:[row,row]},{...snapshot,rows:[{...row,debtAccountId:'absent'}]},{...snapshot,authorityId:'b'.repeat(32)},{...snapshot,revision:1}]){
  assert.throws(()=>prepareFinanceRefresh(old,remote));
 }
 assert.equal(f.read(),old);
});
test('server revision race and local edit during pull do not commit a partial refresh',async()=>{
 const f=refreshFixture(),old=f.read();let calls=0;
 await assert.rejects(runFinanceRefresh({...f.options,client:{...f.client,status:async()=>({...f.status,revision:++calls===1?2:3})}}));
 assert.equal(f.saved(),old);
 await assert.rejects(runFinanceRefresh({...f.options,client:{...f.client,pull:async()=>{f.edit(x=>({...x,personalTasks:[{text:'new edit'}]}));f.save();return snapshot;}}}));
 assert.equal(f.saved().personalTasks[0].text,'new edit');assert.equal(f.saved().financeSync.revision,1);
});
test('transport errors, locked vault and failed durable save cannot report refresh success',async()=>{
 const f=refreshFixture(),old=f.saved();
 await assert.rejects(runFinanceRefresh({...f.options,client:{...f.client,pull:async()=>{throw Error('lost');}}}),/lost/);
 await assert.rejects(runFinanceRefresh({...f.options,commit:async()=>{throw Error('save failed');}}),/save failed/);
 await assert.rejects(runFinanceRefresh({...f.options,client:{...f.client,pull:async()=>{f.close();return snapshot;}}}));
 assert.equal(f.saved(),old);
});

import {createFinanceSyncCycle} from '../artifacts/market-compass/src/lib/financeSyncCycle.ts';
function cycleFixture(){
 const f=fixture(),run=createFinanceSyncCycle();
 let revision=0,requests=[],online=true;
 const client={send:async op=>{requests.push('send:'+op.operationId);revision++;return receipt(op);},
 status:async()=>{requests.push('status');return {authorityId,revision,rowCount:f.saved().expenseEntries.length,accountCount:f.saved().accounts.length};},
 pull:async()=>assert.fail('unchanged revision must not pull')};
 return {...f,run,requests,client,options:{session:f.session,client,isOnline:()=>online},setOnline:v=>{online=v;}};
}
test('cycle sends pending changes before checking for remote updates and avoids unchanged download',async()=>{
 const f=cycleFixture();
 assert.deepEqual(await f.run(f.options),{status:'unchanged',sent:1,revision:1});
 assert.deepEqual(f.requests,['send:op1','status']);assert.equal(f.saved().financeOutbox.changes.length,0);
});
test('cycle is single-flight and releases its guard after failure',async()=>{
 const f=cycleFixture();let release;const wait=new Promise(resolve=>{release=resolve});
 const first=f.run({...f.options,client:{...f.client,send:async()=>{await wait;throw Error('lost');}}});
 assert.deepEqual(await f.run(f.options),{status:'busy',sent:0,revision:null});
 release();await assert.rejects(first,/lost/);
 assert.ok(f.saved().financeSync.prepared);
 assert.deepEqual(await f.run(f.options),{status:'unchanged',sent:1,revision:1});
});
test('cycle caps outgoing batches and never pulls with remaining edits',async()=>{
 const f=cycleFixture();
 for(let i=2;i<=5;i++){f.edit(old=>captureFinanceChange(old,{...old,expenseEntries:[...old.expenseEntries,{...row,id:'r'+i,amount:12+i}]},'op'+i,createdAt));}f.save();
 assert.deepEqual(await f.run(f.options),{status:'pending',sent:3,revision:3});
 assert.deepEqual(f.requests,['send:op1','send:op2','send:op3']);
 assert.deepEqual(f.saved().financeOutbox.changes.map(x=>x.id),['op4','op5']);
 assert.deepEqual(await f.run(f.options),{status:'unchanged',sent:2,revision:5});
});
test('cycle makes no offline requests and preserves exact prepared send after connection loss',async()=>{
 const f=cycleFixture();f.setOnline(false);
 assert.deepEqual(await f.run(f.options),{status:'offline',sent:0,revision:0});assert.equal(f.requests.length,0);
 f.setOnline(true);let original;
 await assert.rejects(f.run({...f.options,client:{...f.client,send:async op=>{original=op;f.setOnline(false);throw Error('network lost');}}}));
 assert.deepEqual(f.saved().financeSync.prepared,original);
 assert.deepEqual(await f.run(f.options),{status:'offline',sent:0,revision:0});
 f.setOnline(true);await f.run({...f.options,client:{...f.client,send:async op=>{assert.deepEqual(op,original);return f.client.send(op);}}});
 assert.equal(f.saved().financeOutbox.changes.length,0);
});
test('cycle stops on conflict without rebasing, dropping pending edits or pulling',async()=>{
 const f=cycleFixture();
 await assert.rejects(f.run({...f.options,client:{...f.client,send:async()=>{throw Error('Finance reconciliation required');}}}),/reconciliation/);
 assert.equal(f.saved().financeOutbox.changes.length,1);assert.equal(f.saved().financeSync.revision,0);
 assert.ok(f.saved().financeSync.prepared);assert.equal(f.requests.length,0);
});
test('clean cycle receives new remote revision through existing save coordinator',async()=>{
 const f=refreshFixture(),run=createFinanceSyncCycle();
 assert.deepEqual(await run({session:f.session,client:{...f.client,send:async()=>assert.fail('no send')},isOnline:()=>true}),{status:'refreshed',sent:0,revision:2});
 assert.deepEqual(f.saved().expenseEntries,snapshot.rows);assert.equal(f.saved().financeOutbox.changes.length,0);
});

import {createFinanceSyncScheduler} from '../artifacts/market-compass/src/lib/financeSyncScheduler.ts';
import {FinanceTemporaryTransportError,createFinanceSyncClient,PERSONAL_SYNC_ORIGIN} from '../artifacts/market-compass/src/lib/financeSyncClient.ts';
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve()};
function schedulerFixture(run){
 let visible=true,seq=0;const timers=new Map(),states=[],calls=[];
 const scheduler=createFinanceSyncScheduler({eligible:()=>visible,run:async active=>{calls.push(active);return run?run(active):{status:'unchanged',sent:0,revision:1};},onState:s=>states.push(s),
 schedule:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq},cancel:id=>timers.delete(id)});
 const fire=async(ms)=>{assert.equal(timers.size,1);const [id,t]=[...timers][0];assert.equal(t.ms,ms);timers.delete(id);t.fn();await flush()};
 return {scheduler,timers,states,calls,fire,visibility:v=>{visible=v;scheduler.notify()}};
}
test('foreground scheduler starts explicitly, polls at low frequency and pauses when hidden',async()=>{
 const f=schedulerFixture();assert.equal(f.timers.size,0);
 f.scheduler.start();await f.fire(0);assert.equal(f.calls.length,1);
 await f.fire(60000);assert.equal(f.calls.length,2);
 f.visibility(false);assert.equal(f.timers.size,0);assert.equal(f.scheduler.getState(),'paused');
 f.visibility(true);await f.fire(5000);assert.equal(f.calls.length,3);
 f.scheduler.stop();assert.equal(f.timers.size,0);assert.equal(f.scheduler.getState(),'stopped');
});
test('scheduler retries only typed temporary errors with capped exponential delay then requires review',async()=>{
 const f=schedulerFixture(async()=>{throw new FinanceTemporaryTransportError()});
 f.scheduler.start();await f.fire(0);await f.fire(15000);await f.fire(30000);await f.fire(60000);
 assert.equal(f.scheduler.getState(),'review');assert.equal(f.timers.size,0);
 f.visibility(false);f.visibility(true);assert.equal(f.timers.size,0);
 f.scheduler.retry();await f.fire(0);assert.equal(f.scheduler.getState(),'retrying');
});
test('scheduler blocks reconciliation or authorization immediately without retry',async()=>{
 const f=schedulerFixture(async()=>{throw Error('Finance reconciliation required')});
 f.scheduler.start();await f.fire(0);assert.equal(f.scheduler.getState(),'review');assert.equal(f.timers.size,0);
});
test('pending batches schedule short delay without overlapping; lock invalidates in-flight permission',async()=>{
 let release;const pending=new Promise(resolve=>{release=resolve});
 const f=schedulerFixture(async active=>{await pending;assert.equal(active(),false);return {status:'pending',sent:1,revision:1}});
 f.scheduler.start();await f.fire(0);
 f.scheduler.notify();assert.equal(f.calls.length,1);assert.equal(f.timers.size,0);
 f.scheduler.stop();release();await flush();assert.equal(f.timers.size,0);
 const g=schedulerFixture(async()=>({status:'pending',sent:3,revision:3}));
 g.scheduler.start();await g.fire(0);await g.fire(5000);assert.equal(g.calls.length,2);
});
test('transport blocks inactive requests and marks only temporary transport responses retryable',async()=>{
 const options={edition:'personal',pageOrigin:PERSONAL_SYNC_ORIGIN,credential:'A'.repeat(64)};
 let calls=0;
 const closed=createFinanceSyncClient({...options,canRequest:()=>false,fetchImpl:async()=>{calls++;assert.fail('no request')}});
 await assert.rejects(closed.status());assert.equal(calls,0);
 for(const status of [429,502,503,504]){
  const c=createFinanceSyncClient({...options,fetchImpl:async()=>new Response('',{status})});
  await assert.rejects(c.status(),FinanceTemporaryTransportError);
 }
 for(const status of [401,403,400,500]){
  const c=createFinanceSyncClient({...options,fetchImpl:async()=>new Response('',{status})});
  await assert.rejects(c.status(),e=>!(e instanceof FinanceTemporaryTransportError));
 }
 const offline=createFinanceSyncClient({...options,fetchImpl:async()=>{throw new TypeError('network')}});
 await assert.rejects(offline.status(),FinanceTemporaryTransportError);
});

import {previewRemoteDeletion,prepareReviewedDeletion,runReviewedDeletion} from '../artifacts/market-compass/src/lib/financeDeletionReview.ts';
function deletionFixture(){
 const f=refreshFixture();
 f.edit(old=>({...old,accounts:[remoteAccount],expenseEntries:[{...row,debtAccountId:remoteAccount.id}],localFinanceDocuments:[{id:'synthetic-doc'}]}));f.save();
 const remote={authorityId,revision:2,rows:[{...row,id:'r2'}],accounts:[]};
 const status={authorityId,revision:2,rowCount:1,accountCount:0};
 return {...f,remote,status,client:{status:async()=>status,pull:async()=>remote}};
}
test('deletion preview identifies removed records and linked rows without guessing document relationships',async()=>{
 const f=deletionFixture(),old=f.read(),review=await previewRemoteDeletion(old,f.remote);
 assert.equal(review.removedRows.length,1);assert.equal(review.removedAccounts.length,1);assert.equal(review.formerlyLinkedRows.length,1);
 assert.equal(review.documentReviewCount,1);assert.equal(review.canApprove,true);assert.equal(f.read(),old);
 await assert.rejects(prepareReviewedDeletion(old,f.remote,{reviewDigest:review.reviewDigest,documentsReviewed:false}));
});
test('approved deletion atomically preserves original finance baseline and unrelated local data',async()=>{
 const f=deletionFixture(),old=f.read(),review=await previewRemoteDeletion(old,f.remote);
 const approval={reviewDigest:review.reviewDigest,documentsReviewed:true};
 assert.deepEqual(await runReviewedDeletion({...f.session,client:f.client,approval}),{status:'reviewed-deletion-saved',revision:2});
 const next=f.saved();assert.deepEqual(next.expenseEntries,f.remote.rows);assert.deepEqual(next.accounts,[]);
 assert.deepEqual(next.financeDeletionRecovery[0].rows,old.expenseEntries);assert.deepEqual(next.financeDeletionRecovery[0].accounts,old.accounts);
 assert.deepEqual(next.localFinanceDocuments,old.localFinanceDocuments);assert.deepEqual(next.personalTasks,old.personalTasks);assert.deepEqual(next.financeOutbox,old.financeOutbox);
 await assert.rejects(runReviewedDeletion({...f.session,client:f.client,approval}));
});
test('deletion rejects orphan links, stale approvals, pending work and archive capacity',async()=>{
 const f=deletionFixture(),old=f.read(),review=await previewRemoteDeletion(old,f.remote),approval={reviewDigest:review.reviewDigest,documentsReviewed:true};
 const orphan={...f.remote,rows:[{...row,debtAccountId:remoteAccount.id}]};
 assert.equal((await previewRemoteDeletion(old,orphan)).canApprove,false);
 await assert.rejects(prepareReviewedDeletion(old,orphan,approval));
 await assert.rejects(prepareReviewedDeletion({...old,personalTasks:[{text:'changed'}]},f.remote,approval));
 await assert.rejects(prepareReviewedDeletion(old,{...f.remote,revision:3},approval));
 await assert.rejects(previewRemoteDeletion({...old,financeOutbox:fixture().read().financeOutbox},f.remote));
 assert.equal((await previewRemoteDeletion({...old,financeDeletionRecovery:Array(10).fill(review.archive)},f.remote)).canApprove,false);
});
test('reviewed deletion rejects changing remote revision, concurrent edits and failed save',async()=>{
 const f=deletionFixture(),old=f.read(),review=await previewRemoteDeletion(old,f.remote),approval={reviewDigest:review.reviewDigest,documentsReviewed:true};
 let calls=0;
 await assert.rejects(runReviewedDeletion({...f.session,approval,client:{...f.client,status:async()=>({...f.status,revision:++calls===1?2:3})}}));
 await assert.rejects(runReviewedDeletion({...f.session,approval,client:f.client,commit:async()=>{throw Error('save failed')}}),/save failed/);
 assert.equal(f.saved(),old);
 await assert.rejects(runReviewedDeletion({...f.session,approval,client:{...f.client,pull:async()=>{f.edit(x=>({...x,personalTasks:[]}));f.save();return f.remote;}}}));
 assert.equal(f.saved().financeSync.revision,1);assert.equal(f.saved().financeDeletionRecovery,undefined);
});
