import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePersonalTaskProposal,approvePersonalTaskProposal} from '../artifacts/market-compass/src/lib/personalTaskApproval.mjs';

test('a proposal has no effect and requires explicit owner approval',()=>{
  const p=preparePersonalTaskProposal('  Review reading list  ','2026-12-20');
  assert.deepEqual(p,{kind:'personal_task.create',title:'Review reading list',dueDate:'2026-12-20'});
  assert.ok(Object.isFrozen(p));
  for(const consent of [false,undefined,null,1,'true'])assert.throws(()=>approvePersonalTaskProposal(p,consent),/approval/);
  assert.deepEqual(approvePersonalTaskProposal(p,true),{title:'Review reading list',dueDate:'2026-12-20'});
});
test('only the supported local action and valid fields can be approved',()=>{
  for(const title of ['', '  ', 'x'.repeat(161), 'a'+String.fromCharCode(10)+'b', String.fromCharCode(0)])assert.throws(()=>preparePersonalTaskProposal(title));
  for(const date of ['2026-02-30','2026-13-01','tomorrow',''])assert.throws(()=>preparePersonalTaskProposal('Task',date));
  assert.equal(preparePersonalTaskProposal('Task').dueDate,null);
  for(const kind of ['payment.send','file.delete','trade.execute',undefined])
    assert.throws(()=>approvePersonalTaskProposal({kind,title:'Task',dueDate:null},true),/Unsupported/);
  assert.throws(()=>approvePersonalTaskProposal({kind:'personal_task.create',title:'',dueDate:null},true));
});
