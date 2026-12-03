/** Local comparison only. Identical hypothetical capital and horizon;
 * no transfer, tax assumptions, lender quote or automatic recommendation.
 * Interest is simple APR/365; actual lender balances, fees and terms differ.
 */
import {tradeBudget,type Debt} from './tradeIntelligence.ts';
export type DebtComparison={capital:number;days:number;principalReduced:number;estimatedInterestAvoided:number;marketMeanPnl:number|null;marketWorstPnl:number|null;breakEvenReturn:number;unallocated:number};
export function compareDebtOpportunity(accounts:Debt[],funds:string,confirmed:boolean,confirmedNoDebt:boolean,market:{meanNetReturn:number|null;worstNetReturn:number|null}|null=null):DebtComparison{
 const budget=tradeBudget(accounts,funds,confirmed,confirmedNoDebt);
 const capital=budget.paperAllocation,days=5;
 let left=capital,interest=0;
 for(const debt of accounts.map(a=>({balance:Number(a.balance),apr:Number(a.apr)})).sort((a,b)=>b.apr-a.apr)){
  const reduction=Math.min(left,debt.balance);
  interest+=reduction*debt.apr/100*days/365;
  left-=reduction;if(left<=0)break;
 }
 const round=(n:number)=>Math.round(n*100)/100;
 const pnl=(n:number|null|undefined)=>typeof n==='number'&&Number.isFinite(n)&&n>=-1&&n<=1e9?round(capital*n):null;
 return {capital,days,principalReduced:round(capital-left),estimatedInterestAvoided:round(interest),marketMeanPnl:pnl(market?.meanNetReturn),marketWorstPnl:pnl(market?.worstNetReturn),breakEvenReturn:capital>0?interest/capital:0,unallocated:round(left)};
}
