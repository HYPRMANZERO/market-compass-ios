import {parseMoneyAmount,validateExpenseEntry,suggestKnownSpendCategory, type ExpenseEntry,type ExpenseKind,type ExpenseCategory} from './monthlyExpenses.ts';
import type {TransactionIntake} from './transactionEntryPreview.ts';

export type TransactionReviewRow={
 id:string;date:string;kind:ExpenseKind|'';category:ExpenseCategory;
 description:string;amount:string;paidVia:string;accountLabel:string;
 debtAccountId?:string;remainingBalance?:string;expectedBalance?:string;
};
export function makeTransactionReviewRows(intake:TransactionIntake,region:string,id:()=>string):TransactionReviewRow[]{
 return intake.entries.map(entry=>{
  const kind:ExpenseKind|''=entry.kind==='income'?'income':
    /^car payment$/i.test(entry.label)?'debt-payment':entry.kind==='outflow'?'expense':'';
  const category:ExpenseCategory=!kind?'unsorted':
    kind==='income'&&/^(sal|salary|wages)$/i.test(entry.label)?'salary':
    kind==='debt-payment'&&/^car payment$/i.test(entry.label)?'car':
    kind==='expense'&&/^(tank(?:\s+x\d+)?|train ticket)$/i.test(entry.label)?'transport':
    suggestKnownSpendCategory(kind,entry.label,region);
  // The heading is a proposed cycle date, not proof of each payment date.
  return {id:id(),date:intake.date??'',kind,category,description:entry.label,
    amount:(entry.cents/100).toFixed(2),paidVia:'Not specified',accountLabel:''};
 });
}
export function prepareConfirmedRows(rows:TransactionReviewRow[],currency:string,recordedAt:string):ExpenseEntry[]{
 if(!rows.length||rows.length>30||currency!=='ZAR'||!Number.isFinite(Date.parse(recordedAt)))throw Error('Review the transaction batch and ZAR currency.');
 const ids=new Set<string>();
 return rows.map(row=>{
  if(!row.kind||!row.id||ids.has(row.id))throw Error('Choose a transaction direction for each row.');
  ids.add(row.id);
  const entry:ExpenseEntry={id:row.id,date:row.date,recordedAt,kind:row.kind,
    category:row.category,description:row.description.trim(),paidVia:row.paidVia.trim(),
    amount:parseMoneyAmount(row.amount),currency,
    ...(row.accountLabel.trim()?{accountLabel:row.accountLabel.trim()}:{}),
    ...(row.kind==='debt-payment'&&row.debtAccountId?{debtAccountId:row.debtAccountId,
      remainingBalance:row.remainingBalance?.trim()?parseMoneyAmount(row.remainingBalance,{zeroAllowed:true}):null}:{})};
  return validateExpenseEntry(entry);
 });
}
const signature=(entry:ExpenseEntry)=>JSON.stringify([
 entry.date,entry.currency,entry.kind,Math.round(entry.amount*100),
 entry.description.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ')
]);
/** Conservative atomic append: an overlap blocks the whole batch, never deletes
 * a record. Manual entry remains available for legitimate repeated payments. */
export function appendConfirmedRows(existing:ExpenseEntry[],incoming:ExpenseEntry[]){
 const ids=new Set(existing.map(e=>e.id));
 const signatures=new Set(existing.map(signature));
 if(!incoming.length||incoming.length>30)return {entries:existing,added:false};
 for(const entry of incoming){
  validateExpenseEntry(entry);
  if(ids.has(entry.id)||signatures.has(signature(entry)))return {entries:existing,added:false};
  ids.add(entry.id);signatures.add(signature(entry));
 }
 return {entries:[...existing,...incoming],added:true};
}
