import test from 'node:test';
import assert from 'node:assert/strict';
import {assessTrade,tradeBudget,createPaperTrade,settlePaperTrades,summarizeTradeResearch} from '../artifacts/market-compass/src/lib/tradeIntelligence.ts';
const DAY=86400000,now=Date.parse('2026-12-01T12:00:00Z');
function fixture(length=730,trend=.003,end=now-DAY){
 const endDay=Math.floor(end/DAY)*DAY;
 const candles=Array.from({length},(_,i)=>({date:new Date(endDay-(length-1-i)*DAY).toISOString(),open:100*(1+trend)**i,close:100*(1+trend)**(i+1)}));
 return {symbol:'SOLUSD',source:'Kraken Spot REST · public OHLC',currency:'USD',asOf:candles.at(-1).date,candles};
}
const debt=[{balance:'20000',apr:'25',minimumPayment:'600'}],budget=tradeBudget(debt,'500',true,false);
test('missing funds, debt values and unconfirmed empty accounts cannot produce a plan',()=>{
 for(const args of [[debt,'',true,false],[debt,'-100',true,false],[debt,'500',false,false],[[],'500',true,false],[[{...debt[0],apr:''}],'100',true,false]])assert.throws(()=>tradeBudget(...args));
 assert.equal(budget.totalDebt,20000);assert.equal(budget.paperAllocation,25);
});
test('positive synthetic historical outcomes do not override high debt APR or missing data',()=>{
 const result=assessTrade(fixture(),budget,30,now);
 assert.equal(result.primary,'no-trade');assert.ok(result.holdout.samples>=30);assert.equal(result.holdout.historicalWinRate,1);
 assert.ok(result.estimatedProbability>0.9);assert.ok(result.validationBrier<.25);
 const short=assessTrade(fixture(180),budget,30,now);
 assert.equal(short.estimatedProbability,null);assert.equal(short.holdout?.historicalWinRate??null,null);
 const lowerRisk=assessTrade(fixture(),tradeBudget([{...debt[0],apr:'5'}],'500',true,false),30,now);
 assert.equal(lowerRisk.primary,'paper-review');
});
test('gaps, incomplete bars, bad cost and negative trends fail closed',()=>{
 const data=fixture();data.candles.splice(10,1);assert.throws(()=>assessTrade(data,budget,30,now));
 assert.throws(()=>assessTrade(fixture(730,.003,now),budget,30,now));
 assert.throws(()=>assessTrade(fixture(),budget,0,now));
 const down=assessTrade(fixture(730,-.003),budget,30,now);
 assert.equal(down.primary,'no-trade');assert.equal(down.estimatedProbability,null);
});
test('paper trades never fill retrospectively, preserve source and settle once after five complete future bars',()=>{
 const series=fixture(),a=assessTrade(series,budget,30,now),p=createPaperTrade(a,'synthetic-one',[],now);
 assert.equal(p.state,'pending');assert.equal(p.eligibleEntryDate,'2026-12-02');
 assert.throws(()=>createPaperTrade(a,'synthetic-two',[p],now));
 assert.deepEqual(settlePaperTrades([p],series,now),[p]);
 const future=fixture(730,.003,now+5*DAY);
 assert.deepEqual(settlePaperTrades([p],future,now+5*DAY),[p]); // fifth bar incomplete
 const completed=fixture(730,.003,now+6*DAY);
 assert.deepEqual(settlePaperTrades([p],{...completed,source:'other'},now+7*DAY),[p]);
 const [closed]=settlePaperTrades([p],completed,now+7*DAY);
 assert.equal(closed.state,'closed');assert.equal(closed.entryDate,'2026-12-02');assert.equal(closed.exitDate,'2026-12-06');
 assert.deepEqual(settlePaperTrades([closed],completed,now+7*DAY),[closed]);
 assert.equal(summarizeTradeResearch(a,[closed]).paperClosed,0);
 const current=assessTrade(completed,budget,30,now+7*DAY,[closed]);const s=summarizeTradeResearch(current,[closed]);assert.equal(s.paperClosed,1);assert.equal(s.paperWins,1);
});
test('forward losses veto a favorable historical setup, without changing the holdout probability',()=>{
 const series=fixture(),b=tradeBudget([{...debt[0],apr:'5'}],'500',true,false);
 const original=assessTrade(series,b,30,now);
 const day=n=>new Date(now+n*DAY).toISOString().slice(0,10);
 const outcomes=Array.from({length:10},(_,i)=>{
  const start=-70+i*6,entry=100,exit=99,cost=.003,netReturn=exit/entry*(1-cost)/(1+cost)-1;
  return {...createPaperTrade(original,'paper-'+i,[],now),signalDate:day(start-2),eligibleEntryDate:day(start),state:'closed',entryDate:day(start),exitDate:day(start+4),entry,exit,netReturn,simulatedPnl:Math.round(b.paperAllocation*netReturn*100)/100};
 });
 const result=assessTrade(series,b,30,now,outcomes);
 assert.equal(original.primary,'paper-review');assert.equal(result.primary,'no-trade');assert.equal(result.priorPaperSamples,10);
 assert.equal(result.estimatedProbability,original.estimatedProbability);
 assert.throws(()=>assessTrade(series,b,30,now,[{...outcomes[0],netReturn:10}]));
 assert.throws(()=>assessTrade(series,b,30,now,[outcomes[0],{...outcomes[0],id:'duplicate-period'}]));
});
