import test from 'node:test';
import assert from 'node:assert/strict';
import {accountTransactionHistory} from '../artifacts/market-compass/src/lib/accountTransactionHistory.ts';

const accounts=[{id:'a',name:'Synthetic A'},{id:'b',name:'Synthetic B'}];
const row=(id,account,amount,kind='expense',date='2026-11-26')=>({id,debtAccountId:account,amount,kind,date,recordedAt:date+'T12:00:00Z',currency:'ZAR',category:'other',description:'Synthetic',paidVia:'test'});
test('account amounts reconcile exactly in cents, independently of other accounts and transfers',()=>{
 const rows=[row('1','a',0.1),row('2','a',0.2,'debt-payment'),row('3','a',0.1,'income'),row('4','a',0.2,'income'),row('5','a',100,'transfer'),row('6','b',0.2),row('7','missing',2)];
 const result=accountTransactionHistory(accounts,rows,'ZAR');
 assert.equal(result.groups[0].outflow,0.3);
 assert.equal(result.groups[0].inflow,0.3);
 assert.equal(result.groups[1].outflow,0.2);
 assert.deepEqual(result.unlinked.map(x=>x.id),['7']);
});
test('indexed result preserves descending order, account order, and original ledger',()=>{
 const rows=[row('1','a',1,'expense','2026-11-01'),row('2','a',2,'expense','2026-11-27'),row('3','missing',3),row('4',undefined,4,'expense','2026-11-25')];
 const before=JSON.stringify(rows);
 const result=accountTransactionHistory(accounts,rows,'ZAR');
 assert.deepEqual(result.groups.map(x=>x.id),['a','b']);
 assert.deepEqual(result.groups[0].entries.map(x=>x.id),['2','1']);
 assert.equal(result.groups[1].entries.length,0);
 assert.deepEqual(result.unlinked.map(x=>x.id),['3','4']);
 assert.equal(JSON.stringify(rows),before);
});
