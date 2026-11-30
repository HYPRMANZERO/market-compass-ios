import test from 'node:test';
import assert from 'node:assert/strict';
import {applyConfirmedDebtBalances,debtPaymentProgress} from '../artifacts/market-compass/src/lib/debtBalanceReview.ts';
import {prepareConfirmedRows,appendConfirmedRows} from '../artifacts/market-compass/src/lib/confirmedTransactionBatch.ts';
import {recurringSpendCandidates,recurringPaymentReviews} from '../artifacts/market-compass/src/lib/recurringSpendInsights.ts';
const account={id:'loan-a',name:'Synthetic car',balance:'10000',apr:'12',minimumPayment:'1000'};
const row={id:'test-pay',date:'2026-11-26',kind:'debt-payment',category:'car',description:'Synthetic car installment',paidVia:'Test',amount:'1000',accountLabel:'Synthetic car',debtAccountId:account.id,remainingBalance:'9150',expectedBalance:'10000'};
const entry=()=>prepareConfirmedRows([row],'ZAR','2026-11-30T10:00:00Z')[0];
const proposal={entryId:row.id,accountId:account.id,expectedBalance:account.balance};
test('confirmed current lender balance updates the dashboard account, not installment subtraction',()=>{
 const saved=entry(),next=applyConfirmedDebtBalances([account],[saved],[proposal]);
 assert.equal(saved.remainingBalance,9150);assert.equal(saved.debtAccountId,account.id);
 assert.equal(next[0].balance,'9150');assert.equal(account.balance,'10000');
 assert.equal(next[0].apr,'12');
 const zero=prepareConfirmedRows([{...row,remainingBalance:'0'}],'ZAR','2026-11-30T10:00:00Z');
 assert.equal(applyConfirmedDebtBalances([account],zero,[proposal])[0].balance,'0');
});
test('unknown post-payment balance does not imply principal reduction',()=>{
 const saved=prepareConfirmedRows([{...row,remainingBalance:''}],'ZAR','2026-11-30T10:00:00Z')[0];
 assert.equal(saved.remainingBalance,null);
 assert.equal(applyConfirmedDebtBalances([account],[saved],[])[0].balance,'10000');
 assert.equal(applyConfirmedDebtBalances([account],[saved],[proposal]),null);
});
test('stale or duplicated balance proposal is rejected and replay blocks ledger append',()=>{
 const saved=entry();
 assert.equal(applyConfirmedDebtBalances([{...account,balance:'9000'}],[saved],[proposal]),null);
 assert.equal(applyConfirmedDebtBalances([account],[saved],[proposal,proposal]),null);
 assert.equal(applyConfirmedDebtBalances([account],[{...saved,kind:'expense'}],[proposal]),null);
 assert.equal(appendConfirmedRows([saved],[saved]).added,false);
});
test('repayment progress counts only eligible cycle payments once',()=>{
 const saved=entry();
 const result=debtPaymentProgress([saved,saved,{...saved,id:'future',date:'2026-12-01'},{...saved,id:'old',date:'2026-11-25'},{...saved,id:'other',kind:'expense'},{...saved,id:'missing',debtAccountId:undefined,remainingBalance:null,amount:50}],[account],'2026-11-26','2026-11-30','ZAR');
 assert.deepEqual(result,{paid:1050,count:2,unlinked:1,withoutBalance:0});
});
const expense=(date,id,amount=100,description='Monthly membership',accountLabel='A')=>({date,id,recordedAt:date+'T10:00:00Z',amount,description,accountLabel,kind:'expense',category:'subscriptions',paidVia:'Test',currency:'ZAR'});
test('repeated narration is cleaned and refreshed without altering raw ledger',()=>{
 const rows=['2026-09-28','2026-10-28','2026-11-28'].map((d,i)=>expense(d,'r'+i,100,'MONTHLY MEMBERSHIP MONTHLY MEMBERSHIP'));
 const patterns=recurringPaymentReviews(rows,'2026-11-30');
 assert.equal(patterns.length,1);assert.equal(patterns[0].label,'MONTHLY MEMBERSHIP');assert.equal(patterns[0].confidence,'observed-pattern');assert.equal(patterns[0].currentCycleObserved,true);
 assert.equal(rows[0].description,'MONTHLY MEMBERSHIP MONTHLY MEMBERSHIP');
});
test('newer or changed outflows remain review candidates, never strong obligations',()=>{
 const rows=[expense('2026-10-28','a'),expense('2026-11-28','b',160)];
 assert.equal(recurringSpendCandidates(rows,'2026-11-30').length,0);
 const review=recurringPaymentReviews(rows,'2026-11-30');
 assert.equal(review.length,1);assert.equal(review[0].confidence,'needs-review');
 assert.equal(review[0].recentAmount,160);assert.equal(review[0].minAmount,100);
 assert.equal(recurringPaymentReviews([rows[0]],'2026-11-30').length,0);
});
test('different accounts do not manufacture a recurring pattern',()=>{
 const rows=[expense('2026-09-28','a',100,'Monthly membership','A'),expense('2026-10-28','b',100,'Monthly membership','B'),expense('2026-11-28','c',100,'Monthly membership','C')];
 assert.equal(recurringPaymentReviews(rows,'2026-11-30').length,0);
});
