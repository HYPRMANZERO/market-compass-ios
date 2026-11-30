import test from 'node:test';
import assert from 'node:assert/strict';
import {previewFinanceReconciliation as preview} from '../artifacts/market-compass/src/lib/financeReconciliationPreview.ts';
import {emptyFinanceOutbox,captureFinanceChange} from '../artifacts/market-compass/src/lib/financeOutbox.ts';
const at='2026-11-30T08:00:00.000Z',id='a'.repeat(32);
const row={id:'r1',date:'2026-11-26',recordedAt:at,kind:'expense',category:'other',description:'Synthetic expense',paidVia:'Test',amount:10,currency:'ZAR'};
const account={id:'a1',name:'Synthetic lender',balance:'5000',apr:'12',minimumPayment:'100'};
const local=(rows=[],accounts=[])=>({currency:'ZAR',expenseEntries:rows,accounts,financeOutbox:emptyFinanceOutbox()});
const remote=(rows=[],accounts=[])=>({authorityId:id,revision:4,rows,accounts});
test('additive disjoint histories produce candidates without changing inputs',()=>{
 const l=local([row],[account]),r=remote([{...row,id:'r2',amount:12}],[{...account,id:'a2',name:'Other lender'}]);
 const before=JSON.stringify([l,r]),p=preview(l,r);
 assert.equal(p.requiresResolution,false);assert.equal(p.transactions.localCandidates,1);assert.equal(p.transactions.remoteCandidates,1);
 assert.equal(p.accounts.localCandidates,1);assert.equal(JSON.stringify([l,r]),before);
});
test('matching ID and content is counted once, even with different object property order',()=>{
 const r=Object.fromEntries(Object.entries(row).reverse());
 const p=preview(local([row],[account]),remote([r],[account]));
 assert.equal(p.requiresResolution,false);assert.equal(p.transactions.matched,1);assert.equal(p.transactions.possibleDuplicateGroups,0);
});
test('same payment with independent IDs is review-only including normalization',()=>{
 const p=preview(local([row]),remote([{...row,id:'r2',description:' SYNTHETIC   EXPENSE ',paidVia:'Other'}]));
 assert.equal(p.requiresResolution,true);assert.equal(p.transactions.possibleDuplicateGroups,1);assert.equal(p.transactions.localCandidates,0);assert.equal(p.transactions.remoteCandidates,0);
});
test('same-ID edited transaction and conflicting debt balance block reconciliation',()=>{
 const p=preview(local([row],[account]),remote([{...row,amount:11}],[{...account,balance:'4000'}]));
 assert.equal(p.requiresResolution,true);assert.equal(p.transactions.conflicts,1);assert.equal(p.accounts.conflicts,1);
});
test('independent same-name debt accounts are never treated as safe candidates',()=>{
 const p=preview(local([],[account]),remote([],[{...account,id:'a2',name:' SYNTHETIC LENDER ',balance:'6000'}]));
 assert.equal(p.requiresResolution,true);assert.equal(p.accounts.possibleDuplicateGroups,1);assert.equal(p.accounts.localCandidates,0);
});
test('same-side overlaps are detected, legitimate different dates are separate',()=>{
 const p=preview(local([row,{...row,id:'r2'},{...row,id:'r3',date:'2026-11-27'}]),remote());
 assert.equal(p.transactions.possibleDuplicateGroups,1);assert.equal(p.transactions.localCandidates,1);
});
test('orphan debt link, pending edits and currency changes require review',()=>{
 const l=local([{...row,kind:'debt-payment',debtAccountId:'missing'}]);
 assert.equal(preview(l,remote()).orphanCount,1);
 const before=local(),after=captureFinanceChange(before,{...before,expenseEntries:[row]},'op1',at);
 assert.equal(preview(after,remote()).pending,1);assert.equal(preview(after,remote()).requiresResolution,true);
 assert.equal(preview({...before,currency:'USD'},remote()).requiresResolution,true);
});
test('invalid duplicate IDs, invalid snapshot revision and fractional cents fail closed',()=>{
 assert.throws(()=>preview(local([row,row]),remote()));
 assert.throws(()=>preview(local(),{...remote(),revision:-1}));
 assert.throws(()=>preview(local([{...row,amount:10.001}]),remote()));
});

import {enrollMatchingBaseline} from '../artifacts/market-compass/src/lib/financeSyncState.ts';
test('matching but ambiguous histories cannot bypass the enrollment UI guard',()=>{
 const rows=[row,{...row,id:'r2'}];
 assert.throws(()=>enrollMatchingBaseline(local(rows),remote(rows),true));
 const orphan={...row,kind:'debt-payment',debtAccountId:'missing'};
 assert.throws(()=>enrollMatchingBaseline(local([orphan]),remote([orphan]),true));
 assert.equal(enrollMatchingBaseline(local([row]),remote([row]),true).financeSync.revision,4);
});

import {financeConflictEvidence,previewFinanceSourceChoices} from '../artifacts/market-compass/src/lib/financeReconciliationPreview.ts';
test('conflict review exposes both complete versions without altering either history',()=>{
 const l=local([row],[account]),r=remote([{...row,amount:11}],[{...account,balance:'4000'}]);
 const before=JSON.stringify([l,r]),e=financeConflictEvidence(l,r);
 assert.equal(e.transactions.conflicts[0].device.amount,10);
 assert.equal(e.transactions.conflicts[0].authority.amount,11);
 assert.equal(e.accounts.conflicts[0].authority.balance,'4000');
 assert.equal(JSON.stringify([l,r]),before);
});
test('explicit source selections form a non-committable draft without clearing unresolved duplicate groups',()=>{
 const l=local([row,{...row,id:'r2',amount:11}],[account]),r=remote([{...row,amount:11}],[{...account,balance:'4000'}]);
 const before=JSON.stringify([l,r]);
 assert.equal(previewFinanceSourceChoices(l,r,[]).unresolved,2);
 const draft=previewFinanceSourceChoices(l,r,[{collection:'transactions',id:'r1',source:'authority'},{collection:'accounts',id:'a1',source:'device'}]);
 assert.equal(draft.chosen,2);assert.equal(draft.unresolved,0);
 assert.equal(draft.remainingDuplicateTransactions,1);assert.equal(draft.canCommit,false);
 assert.equal(JSON.stringify([l,r]),before);
});
test('invalid or repeated source selections reject and independent ID duplicates remain visible',()=>{
 const l=local([row]),r=remote([{...row,id:'r2'}]);
 assert.equal(financeConflictEvidence(l,r).transactions.duplicates[0].length,2);
 assert.throws(()=>previewFinanceSourceChoices(l,r,[{collection:'transactions',id:'r1',source:'device'}]));
 const conflicted=remote([{...row,amount:11}]);
 const c={collection:'transactions',id:'r1',source:'device'};
 assert.throws(()=>previewFinanceSourceChoices(l,conflicted,[c,c]));
 assert.equal(previewFinanceSourceChoices(l,r,[]).canCommit,false);
});
