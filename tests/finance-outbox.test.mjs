import test from 'node:test';
import assert from 'node:assert/strict';
import {captureFinanceChange,emptyFinanceOutbox,outboxStatus} from '../artifacts/market-compass/src/lib/financeOutbox.ts';
import {encryptWorkspace,decryptWorkspace} from '../artifacts/market-compass/src/lib/localVault.ts';
const stamp='2026-11-30T08:00:00Z';
const account={id:'synthetic-loan',name:'Synthetic lender',balance:'5000',apr:'12',minimumPayment:'100'};
const entry={id:'synthetic-pay',date:'2026-11-26',recordedAt:stamp,kind:'debt-payment',category:'car',description:'Synthetic payment',paidVia:'Test',amount:100,currency:'ZAR',debtAccountId:account.id,remainingBalance:4950,note:'Synthetic evidence'};
const original=()=>({expenseEntries:[],accounts:[account],currency:'ZAR',personalTasks:[],financeOutbox:emptyFinanceOutbox()});
test('one approved state transition captures ledger and account changes atomically',()=>{
 const before=original(),after={...before,expenseEntries:[entry],accounts:[{...account,balance:'4950'}]};
 const saved=captureFinanceChange(before,after,'op1',stamp);
 assert.equal(saved.financeOutbox.changes.length,1);
 assert.deepEqual(saved.financeOutbox.changes[0].ledger,[{id:entry.id,before:null,after:entry}]);
 assert.deepEqual(saved.financeOutbox.changes[0].accounts,[{id:account.id,before:account,after:after.accounts[0]}]);
 assert.equal(before.financeOutbox.changes.length,0);
 assert.equal(saved.financeOutbox.changes[0].currencyAfter,'ZAR');
 assert.deepEqual(captureFinanceChange(before,after,'op1',stamp),saved);
});
test('edits and deletion keep original evidence and stable operation ordering',()=>{
 const before=original(),first=captureFinanceChange(before,{...before,expenseEntries:[entry]},'op1',stamp);
 const updated={...entry,amount:110,note:'Updated synthetic evidence'};
 const second=captureFinanceChange(first,{...first,expenseEntries:[updated]},'op2',stamp);
 const third=captureFinanceChange(second,{...second,expenseEntries:[]},'op3',stamp);
 assert.deepEqual(third.financeOutbox.changes.map(c=>c.id),['op1','op2','op3']);
 assert.deepEqual(third.financeOutbox.changes[1].ledger,[{id:entry.id,before:entry,after:updated}]);
 assert.deepEqual(third.financeOutbox.changes[2].ledger,[{id:entry.id,before:updated,after:null}]);
 assert.equal(first.financeOutbox.changes[0].ledger[0].after.amount,100);
});
test('nonfinance changes and reorder-only updates do not generate queue jobs',()=>{
 const base={...original(),expenseEntries:[entry,{...entry,id:'synthetic-2'}]};
 const chat={...base,personalTasks:[{text:'synthetic personal task'}]};
 assert.equal(captureFinanceChange(base,chat,'op1',stamp),chat);
 const ordered={...base,expenseEntries:[...base.expenseEntries].reverse()};
 assert.equal(captureFinanceChange(base,ordered,'op2',stamp).financeOutbox.changes.length,0);
});
test('currency review records context without relabeling historical transactions',()=>{
 const base={...original(),expenseEntries:[entry]};
 const result=captureFinanceChange(base,{...base,currency:'USD'},'op1',stamp);
 assert.equal(result.financeOutbox.changes[0].currencyBefore,'ZAR');
 assert.equal(result.financeOutbox.changes[0].currencyAfter,'USD');
 assert.equal(result.expenseEntries[0].currency,'ZAR');
});
test('malformed, future-version, duplicate ID or full journal preserves local entries and never evicts earlier batches',()=>{
 const before=original(),add={...before,expenseEntries:[entry]};
 const future={version:2,changes:[],needsReconciliation:false};
 const f=captureFinanceChange({...before,financeOutbox:future},add,'op1',stamp);
 assert.equal(f.financeOutbox,future);assert.equal(outboxStatus(f.financeOutbox).needsReconciliation,true);
 const duplicate=captureFinanceChange(before,{...add,expenseEntries:[entry,entry]},'op1',stamp);
 assert.equal(duplicate.expenseEntries.length,2);assert.equal(duplicate.financeOutbox.needsReconciliation,true);
 const saved=captureFinanceChange(before,add,'op1',stamp);
 const full={...saved,financeOutbox:{version:1,changes:Array.from({length:1000},(_,i)=>({...saved.financeOutbox.changes[0],id:'full-'+i})),needsReconciliation:false}};
 const after=captureFinanceChange(full,{...full,expenseEntries:[]},'op2',stamp);
 assert.equal(after.expenseEntries.length,0);assert.equal(after.financeOutbox.changes,full.financeOutbox.changes);assert.equal(after.financeOutbox.needsReconciliation,true);
});
test('queue survives actual encrypted workspace serialization, wrong passwords do not recover it',async()=>{
 const before=original(),saved=captureFinanceChange(before,{...before,expenseEntries:[entry]},'op1',stamp);
 const encrypted=await encryptWorkspace(saved,'synthetic test password only');
 assert.ok(!JSON.stringify(encrypted).includes('Synthetic evidence'));
 assert.deepEqual(await decryptWorkspace(encrypted,'synthetic test password only'),saved);
 await assert.rejects(decryptWorkspace(encrypted,'wrong test password'));
});
