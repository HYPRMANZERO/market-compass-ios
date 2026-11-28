import test from 'node:test';
import assert from 'node:assert/strict';
import {recurringPatterns,historicalEvidence} from '../artifacts/market-compass/src/lib/historicalRecurring.ts';
const row=(id,date,extra={})=>({id,date,recordedAt:date+'T12:00:00Z',kind:'expense',category:'subscriptions',description:'Synthetic membership',paidVia:'Fixture',amount:100,currency:'ZAR',...extra});
const first='2026-09-26',second='2026-10-26',today='2026-11-28';
const patterns=rows=>recurringPatterns(rows,'ZAR',today);
test('different known accounts and known versus unknown accounts do not create false recurrence',()=>{
 assert.equal(patterns([row('a',first,{accountLabel:'Account A'}),row('b',second,{accountLabel:'Account B'})]).length,0);
 assert.equal(patterns([row('a',first,{accountLabel:'Account A'}),row('b',second)]).length,0);
});
test('stable debt identity survives account nickname changes',()=>{
 const result=patterns([row('a',first,{debtAccountId:'loan-a',accountLabel:'Old label'}),row('b',second,{debtAccountId:'loan-a',accountLabel:'New label'})]);
 assert.equal(result.length,1);assert.equal(result[0].observedCycles,2);
});
test('meaningful merchant digits distinguish separate services; long reference noise does not',()=>{
 assert.equal(patterns([row('a',first,{description:'Service 1'}),row('b',second,{description:'Service 2'})]).length,0);
 assert.equal(patterns([row('a',first,{description:'Café membership ref 123456'}),row('b',second,{description:'Café membership ref 654321'})]).length,1);
});
test('duplicate ledger ids count once; invalid out-of-range dates do not break historical review',()=>{
 const a=row('a',first);
 const coverage=historicalEvidence([],[a,a,row('b','1999-01-01')],today);
 assert.equal(coverage.approvedHistoricalEntries,1);
 assert.deepEqual(coverage.historicalCycles,[first]);
 assert.equal(patterns([a,a,row('b','1999-01-01')]).length,0);
});
test('same-cycle payments do not establish recurrence and transfers remain separate',()=>{
 assert.equal(patterns([row('a',first),row('b','2026-10-01')]).length,0);
 assert.equal(patterns([row('a',first),row('b',second,{kind:'transfer'})]).length,0);
});
