import {Link} from 'wouter';
import {ArrowRight} from 'lucide-react';

export const financialReports={
  '/debt-repayments':{title:'Debt repayment progress',summary:'Review recorded repayments and saved debt balances'},
  '/financial-evidence':{title:'Financial evidence',summary:'Review your saved records and planning evidence'},
  '/income-allocation':{title:'Income allocation',summary:'Review recorded income and allocations'},
  '/market-snapshot':{title:'Market snapshot',summary:'Open saved market history'},
} as const;
type ReportPath=keyof typeof financialReports;

export function FinancialReportLink({to,summary}:{to:ReportPath;summary?:string}){
  const report=financialReports[to];
  return <Link href={to} data-report-link={to} className="mc-section-link mb-3 flex min-h-[60px] w-full items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-left shadow-sm hover:bg-muted/50">
    <span className="min-w-0"><span className="block text-[13px] font-semibold">{report.title}</span><span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">{summary??report.summary}</span></span>
    <ArrowRight size={18} className="shrink-0 text-muted-foreground" aria-hidden="true"/>
  </Link>;
}
