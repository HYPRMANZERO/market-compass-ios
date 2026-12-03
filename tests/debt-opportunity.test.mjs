import test from 'node:test';
import assert from 'node:assert/strict';
import {compareDebtOpportunity} from '../artifacts/market-compass/src/lib/debtOpportunity.ts';
const debt=(balance,apr)=>({balance,apr,minimumPayment:'0'});
test('same capital and five-day horizon, highest APR first and capped principal',()=>{
 const r=compareDebtOpportunity([debt('10','25'),debt('100','10')],'1000',true,false,{meanNetReturn:.02,worstNetReturn:-.1});
 assert.equal(r.capital,50);assert.equal(r.principalReduced,50);assert.equal(r.estimatedInterestAvoided,.09);assert.equal(r.marketMeanPnl,1);assert.equal(r.marketWorstPnl,-5);assert.equal(r.days,5);
 assert.ok(Math.abs(r.breakEvenReturn-6.5*5/365/50)<1e-12);
 const small=compareDebtOpportunity([debt('10','25')],'1000',true,false);
 assert.equal(small.principalReduced,10);assert.equal(small.unallocated,40);assert.equal(small.marketMeanPnl,null);
});
test('debt comparison works offline with explicit inputs, including no debt and no funds',()=>{
 assert.throws(()=>compareDebtOpportunity([debt('100','')],'1000',true,false));
 assert.throws(()=>compareDebtOpportunity([],'1000',true,false));
 assert.throws(()=>compareDebtOpportunity([debt('100','25')],'1000',false,false));
 const empty=compareDebtOpportunity([],'1000',true,true);assert.equal(empty.estimatedInterestAvoided,0);assert.equal(empty.unallocated,50);
 const zero=compareDebtOpportunity([debt('100','25')],'0',true,false);assert.equal(zero.breakEvenReturn,0);assert.equal(zero.principalReduced,0);
});
