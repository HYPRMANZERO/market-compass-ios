import {useState} from 'react';
import {EXPENSE_CATEGORIES,EXPENSE_KINDS,type ExpenseEntry,type ExpenseKind,type ExpenseCategory} from '@/lib/monthlyExpenses';
import {appendConfirmedRows,makeTransactionReviewRows,prepareConfirmedRows,type TransactionReviewRow} from '@/lib/confirmedTransactionBatch';
import type {TransactionIntake} from '@/lib/transactionEntryPreview';

export default function TransactionEntryReview({intake,currency,region,existing,onCommit,onCancel}:{
 intake:TransactionIntake;currency:string;region:string;existing:ExpenseEntry[];
 onCommit:(rows:ExpenseEntry[])=>void;onCancel:()=>void;
}){
 const [rows,setRows]=useState(()=>makeTransactionReviewRows(intake,region,()=>crypto.randomUUID()));
 const [confirmed,setConfirmed]=useState(false);
 const [error,setError]=useState('');
 const [submitted,setSubmitted]=useState<ExpenseEntry[]|null>(null);
 const update=(id:string,patch:Partial<TransactionReviewRow>)=>{
  setRows(old=>old.map(row=>row.id===id?{...row,...patch}:row));setConfirmed(false);setError('');
 };
 const complete=submitted!==null&&submitted.every(row=>existing.some(entry=>entry.id===row.id));
 const field='mt-1 w-full min-h-11 rounded-lg border border-border bg-background px-2 py-2 text-[16px]';
 function commit(){
  if(!confirmed||submitted||intake.unresolved.length)return;
  try{
   const entries=prepareConfirmedRows(rows,currency,new Date().toISOString());
   if(!appendConfirmedRows(existing,entries).added)throw Error('Possible duplicate or repeated transaction. Nothing was added. Review Spend; use manual entry for a legitimate repeat.');
   onCommit(entries);setSubmitted(entries);setError('');
  }catch(e){setError(e instanceof Error?e.message:'Unable to prepare transaction records.');}
 }
 return <section aria-label="Review transaction batch" className="rounded-2xl border border-primary/35 bg-card p-3 text-[12px]">
  <h3 className="text-sm font-bold">Review income and expenses</h3>
  {complete?<p role="status" className="mt-2">Added {submitted.length} entries to this device's ledger. Check Spend and the encrypted vault save status. HYPRBOX synchronization is not available in this release.</p>:<>
   <p className="mt-2 text-muted-foreground">Dates and categories are suggestions. Confirm actual transaction dates, directions, payment methods and accounts. Nothing is sent to the model or paid.</p>
   {intake.unresolved.length>0&&<p role="alert" className="mt-2">Some lines were not parsed. Cancel and correct the original message before recording any of this batch.</p>}
   {currency!=='ZAR'&&<p role="alert">This intake supports ZAR only. Use Spend for other currencies.</p>}
   {rows.map((row,i)=><fieldset key={row.id} disabled={!!submitted} className="mt-3 space-y-2 rounded-xl border border-border p-2">
    <legend className="font-semibold">Entry {i+1}</legend>
    <label className="block">Description<input className={field} value={row.description} maxLength={100} onChange={e=>update(row.id,{description:e.target.value})}/></label>
    <div className="grid grid-cols-2 gap-2">
     <label>Date<input className={field} type="date" value={row.date} onChange={e=>update(row.id,{date:e.target.value})}/></label>
     <label>Amount (ZAR)<input className={field} inputMode="decimal" value={row.amount} onChange={e=>update(row.id,{amount:e.target.value})}/></label>
    </div>
    <label className="block">Direction<select className={field} value={row.kind} onChange={e=>update(row.id,{kind:e.target.value as ExpenseKind|'',category:'unsorted'})}>
     <option value="">Choose direction</option>{EXPENSE_KINDS.map(k=><option key={k.value} value={k.value}>{k.label}</option>)}</select></label>
    <label className="block">Category<select className={field} value={row.category} onChange={e=>update(row.id,{category:e.target.value as ExpenseCategory})}>{EXPENSE_CATEGORIES.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
    <label className="block">Payment method<input className={field} value={row.paidVia} maxLength={60} onChange={e=>update(row.id,{paidVia:e.target.value})}/></label>
    <label className="block">Account nickname (optional)<input className={field} value={row.accountLabel} maxLength={80} onChange={e=>update(row.id,{accountLabel:e.target.value})}/></label>
   </fieldset>)}
   {!submitted&&<label className="mt-3 flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I reviewed every entry, including dates and any unspecified accounts or categories.</label>}
   {error&&<p role="alert" className="mt-2 text-destructive">{error}</p>}
   {submitted?<p role="status" className="mt-2">Waiting for ledger update. If entries do not appear, check Spend for overlapping records. Do not resubmit blindly.</p>:
    <button type="button" disabled={!confirmed||!rows.length||!!intake.unresolved.length||currency!=='ZAR'} onClick={commit} className="mt-3 min-h-11 w-full rounded-xl bg-primary px-3 font-bold text-primary-foreground disabled:opacity-40">Record reviewed entries</button>}
  </>}
  <button type="button" onClick={onCancel} className="mt-2 min-h-11 w-full rounded-xl border border-border px-3">{submitted?'Close review':'Cancel review'}</button>
 </section>;
}
