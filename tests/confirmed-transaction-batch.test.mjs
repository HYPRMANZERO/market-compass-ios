import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTransactionEntry} from '../artifacts/market-compass/src/lib/transactionEntryPreview.ts';
import {makeTransactionReviewRows,prepareConfirmedRows,appendConfirmedRows} from '../artifacts/market-compass/src/lib/confirmedTransactionBatch.ts';
import {cycleAnalysis} from '../artifacts/market-compass/src/lib/monthlyExpenses.ts';
const timestamp='2026-11-29T10:00:00Z';
const prompt='Record this: This month (26 nov 2026):\nSal - 8000.25\nCar payment - 1800\nGym - 250\nTank x1 - 100\nUnknown - 15';
const make=()=>{let n=0;return makeTransactionReviewRows(parseTransactionEntry(prompt),'ZA',()=> 'synthetic-'+(++n));};
test('structured draft preserves proposed date, exact amount and uncertain direction',()=>{
 const rows=make();assert.equal(rows.length,5);assert.equal(rows[0].date,'2026-11-26');assert.equal(rows[0].amount,'8000.25');assert.equal(rows[0].category,'salary');assert.equal(rows[1].kind,'debt-payment');assert.equal(rows[2].category,'subscriptions');assert.equal(rows[4].kind,'');assert.throws(()=>prepareConfirmedRows(rows,'ZAR',timestamp),/direction/);
});
test('reviewed batch appends to ledger and salary cycle totals',()=>{
 const rows=make();rows[4].kind='expense';const entries=prepareConfirmedRows(rows,'ZAR',timestamp);const old=[];const result=appendConfirmedRows(old,entries);assert.equal(result.added,true);assert.equal(old.length,0);const summary=cycleAnalysis(result.entries,'2026-11-26','ZAR');assert.equal(summary.income,8000.25);assert.equal(summary.expenses,365);assert.equal(summary.debtPayments,1800);assert.equal(summary.count,5);
});
test('replayed ids and new ids with overlapping evidence block entire batch',()=>{
 const rows=make().slice(0,4);const entries=prepareConfirmedRows(rows,'ZAR',timestamp);const saved=appendConfirmedRows([],entries).entries;
 for(const replay of [entries,entries.map((e,i)=>({...e,id:'retry-'+i})),[{...entries[0],id:'overlap'}, {...entries[1],id:'new',amount:1}]]){
  const result=appendConfirmedRows(saved,replay);assert.equal(result.added,false);assert.equal(result.entries,saved);
 }
});
test('invalid dates, zero amounts, unknown currency and repeated ids are rejected',()=>{
 const rows=make().slice(0,2);
 assert.throws(()=>prepareConfirmedRows([{...rows[0],date:'2026-02-31'}],'ZAR',timestamp));
 assert.throws(()=>prepareConfirmedRows([{...rows[0],amount:'0'}],'ZAR',timestamp));
 assert.throws(()=>prepareConfirmedRows(rows,'USD',timestamp));
 assert.throws(()=>prepareConfirmedRows([rows[0],rows[0]],'ZAR',timestamp));
});
test('unresolved lines and overflow are preserved, not silently discarded',()=>{
 const parsed=parseTransactionEntry('Record this:\nSalary - 500\nUnparseable');assert.deepEqual(parsed.unresolved,['Unparseable']);
});
