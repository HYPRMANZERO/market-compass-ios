import {useMemo} from 'react';
import {Link} from 'wouter';
import {ArrowRight} from 'lucide-react';
import {localDate} from '@/lib/dailyBackup';
import {salaryCycle,type ExpenseEntry} from '@/lib/monthlyExpenses';
import {debtPaymentProgress,type BalanceAccount} from '@/lib/debtBalanceReview';
export default function DebtRepaymentProgress({entries,accounts,currency,page=false}:{entries:ExpenseEntry[];accounts:BalanceAccount[];currency:string;page?:boolean}){
 const today=localDate(),cycle=salaryCycle(today);
 const result=useMemo(()=>debtPaymentProgress(entries,accounts,cycle.start,today,currency),[entries,accounts,cycle.start,today,currency]);
 const fmt=(n:number)=>new Intl.NumberFormat('en-ZA',{style:'currency',currency,maximumFractionDigits:2}).format(n);
 return <section aria-label="Debt repayment progress" className={page?"mc-page-report":"mb-4 rounded-[18px] border border-border bg-card p-4"}>
  <div className="flex items-center justify-between gap-2"><h2 className="text-[14px] font-extrabold">Debt repayment progress</h2><Link href="/expenses" className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-border px-3 text-[11px] font-semibold">Review <ArrowRight size={14}/></Link></div>
  <p className="mt-2 text-[11px] text-muted-foreground">Recorded payments this salary cycle</p>
  <strong className="mt-1 block text-[22px] font-extrabold tabular-nums">{result.count?fmt(result.paid):'Not recorded'}</strong>
  <p className="mt-2 text-[11px] leading-5 text-muted-foreground">The outstanding debt total follows your saved lender balances. A repayment may include interest and fees; it does not automatically reduce principal by its full amount.</p>
  {(result.unlinked>0||result.withoutBalance>0)&&<p className="mt-2 rounded-xl bg-muted/45 p-3 text-[11px] leading-5">{result.unlinked} unlinked repayment(s) · {result.withoutBalance} linked repayment(s) without an entered remaining balance. Review in Spend, or provide the current lender balance when recording payments with Compass.</p>}
 </section>;
}
