import {parseMoneyAmount,validateExpenseEntry,type ExpenseEntry} from './monthlyExpenses.ts';
export type BalanceAccount={id:string;name:string;balance:string};
export type DebtBalanceProposal={entryId:string;accountId:string;expectedBalance:string};
/** Absolute, owner-confirmed CURRENT lender balances only. No installment subtraction.
 * Reject a stale account snapshot or two balance updates to the same account.
 * Return null on conflict so caller can preserve the entire workspace.
 */
export function applyConfirmedDebtBalances<T extends BalanceAccount>(accounts:T[],entries:ExpenseEntry[],proposals:DebtBalanceProposal[]):T[]|null{
 const updates=new Map<string,string>();
 for(const proposal of proposals){
  const account=accounts.find(a=>a.id===proposal.accountId);
  const entry=entries.find(e=>e.id===proposal.entryId);
  if(!account||account.balance!==proposal.expectedBalance||updates.has(account.id)||!entry||
    entry.kind!=='debt-payment'||entry.debtAccountId!==account.id||
    entry.remainingBalance===undefined||entry.remainingBalance===null)return null;
  try{
   validateExpenseEntry(entry);
   const balance=parseMoneyAmount(String(entry.remainingBalance),{zeroAllowed:true});
   updates.set(account.id,String(balance));
  }catch{return null;}
 }
 if(!updates.size)return accounts;
 return accounts.map(a=>updates.has(a.id)?{...a,balance:updates.get(a.id)!}:a);
}
export function debtPaymentProgress(entries:readonly ExpenseEntry[],accounts:readonly BalanceAccount[],cycleStart:string,asOf:string,currency:string){
 const ids=new Set(accounts.map(a=>a.id)),seen=new Set<string>();
 let cents=0,count=0,unlinked=0,withoutBalance=0;
 for(const entry of entries){
  try{validateExpenseEntry(entry);}catch{continue;}
  if(entry.kind!=='debt-payment'||entry.currency!==currency||entry.date<cycleStart||entry.date>asOf||seen.has(entry.id))continue;
  seen.add(entry.id);cents+=Math.round(entry.amount*100);count++;
  if(!entry.debtAccountId||!ids.has(entry.debtAccountId))unlinked++;
  else if(entry.remainingBalance===undefined||entry.remainingBalance===null)withoutBalance++;
 }
 return {paid:cents/100,count,unlinked,withoutBalance};
}
