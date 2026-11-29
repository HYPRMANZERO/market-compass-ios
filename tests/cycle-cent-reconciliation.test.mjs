import test from 'node:test';
import assert from 'node:assert/strict';
import {cycleAnalysis} from '../artifacts/market-compass/src/lib/monthlyExpenses.ts';
const entry=(id,amount,kind='expense',date='2026-11-26',paidVia='Synthetic',currency='ZAR')=>({id,amount,kind,date,paidVia,currency,category:kind==='income'?'salary':kind==='transfer'?'savings':'unsorted',description:'Synthetic fixture',recordedAt:'2026-11-26T12:00:00Z'});
test('salary-cycle cash flow reconciles exact cents and excludes transfers and other cycles',()=>{
 const a=cycleAnalysis([entry('a',0.1),entry('b',0.2),entry('c',0.1,'debt-payment'),entry('d',0.7,'income'),entry('e',2,'transfer'),entry('f',99,'expense','2026-12-26'),entry('g',99,'expense','2026-11-25'),entry('h',99,'expense','2026-11-26','Synthetic','USD')],'2026-11-26','ZAR','0.40');
 assert.equal(a.expenses,0.3);assert.equal(a.outflow,0.4);assert.equal(a.recordedDifference,0.3);assert.equal(a.unsortedOutflow,0.4);assert.equal(a.byCategory[0].amount,0.4);assert.equal(a.byPaymentMethod[0].amount,0.4);assert.equal(a.transfers,2);assert.equal(a.count,5);assert.equal(a.percent,100);
});
test('payment method labels cannot collide with object prototype keys',()=>{
 const a=cycleAnalysis([entry('a',0.1,'expense','2026-11-26','__proto__'),entry('b',0.2,'expense','2026-11-26','constructor')],'2026-11-26','ZAR');
 assert.equal(a.byPaymentMethod.length,2);assert.deepEqual(a.byPaymentMethod.map(x=>x.amount),[0.2,0.1]);assert.equal(Object.prototype.amount,undefined);
});
