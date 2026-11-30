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
