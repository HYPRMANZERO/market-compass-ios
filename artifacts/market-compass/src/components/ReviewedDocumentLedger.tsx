import {useMemo,useState,useRef,type Dispatch,type SetStateAction} from 'react';
import PagedRows from './PagedRows';
import {maskDocumentPII} from '@/lib/documentIntelligence';
import {preparedDocumentReview} from '@/lib/reviewSuggestions';
import {documentReconciliation,assertDocumentApprovalDates} from '@/lib/documentReconciliation';
import {localDate} from '@/lib/dailyBackup';
import {timeContextLabel,sourceTimeContext} from '@/lib/documentTimeContext';
import {type LocalFinanceDocument} from '@/lib/localFinanceDocs';
import {suggestRegionalDocumentClassification} from '@/lib/regionalDocumentReview';
import {
  EXPENSE_CATEGORIES,EXPENSE_KINDS,
  type ExpenseEntry,type ExpenseCategory,type ExpenseKind
} from '@/lib/monthlyExpenses';
import {
  applyReviewedDocumentToLedger,allowedDocumentCategories,
  documentAppliedIndices,documentRowBlockReason,type ReviewedLedgerDecision
} from '@/lib/reviewedDocumentLedger';

export type ReviewRow={checked:boolean;date:string;kind:ExpenseKind|'';category:ExpenseCategory|''};
type Props={
  document:LocalFinanceDocument;
  entries:ExpenseEntry[];
  currency:string;
  region?:string;
  currencyReviewRequired:boolean;
  onApply:(entries:ExpenseEntry[])=>void;
  reviewDraft?:Record<number,ReviewRow>;
  onReviewDraftChange?:Dispatch<SetStateAction<Record<number,ReviewRow>>>;
};
const showMoney=(value:number|null)=>value===null?'Unknown amount':
  new Intl.NumberFormat('en-ZA',{style:'currency',currency:'ZAR',maximumFractionDigits:2}).format(value);

/** Suggest classifications locally and require confirmation before posting. */
export default function ReviewedDocumentLedger({
  document,entries,currency,region='ZA',currencyReviewRequired,onApply,reviewDraft,onReviewDraftChange
}:Props){
  const [localDraft,setLocalDraft]=useState<Record<number,ReviewRow>>({});
  const draft=reviewDraft??localDraft,setDraft=onReviewDraftChange??setLocalDraft;
  const dialog=useRef<HTMLDialogElement>(null);
  const [view,setView]=useState<'all'|'selected'>('all');
  const [feedback,setFeedback]=useState('');
  const [error,setError]=useState('');
  const applied=documentAppliedIndices(document,entries);
  const reconciliation=useMemo(()=>
    documentReconciliation(document,entries,currency,region,localDate()),
    [document,entries,currency,region]);
  // A risk cannot be swept into a batch by either "Prepare" or "Select
  // suggested". Rows remain visible for individual examination.
  const risks=reconciliation.findings;
  const categoryConflicts=new Map(risks.filter(r=>r.categoryConflict)
    .map(r=>[r.index,r.categoryConflict!] as const));
  function initialRow(index:number):ReviewRow{
    const line=document.lines[index];
    const suggestion=suggestRegionalDocumentClassification(line,region);
    return {checked:false,date:line.date??'',kind:suggestion?.kind??'',
      category:categoryConflicts.has(index)?'':suggestion?.category??''};
  }
  const ready=document.lines.map((line,index)=>({line,index})).filter(({line,index})=>
    !applied.has(index)&&!documentRowBlockReason(document,line)&&line.amount!==null&&line.amount!==0);
  // Unreviewed movements are visible, but never included in approved Spend totals.
  const pendingCredits=ready.filter(({line})=>line.direction==='incoming')
    .reduce((sum,{line})=>sum+Math.abs(line.amount??0),0);
  const pendingDebits=ready.filter(({line})=>line.direction==='outgoing')
    .reduce((sum,{line})=>sum+Math.abs(line.amount??0),0);
  const pendingUnclear=ready.filter(({line})=>line.direction==='unclassified').length;
  const pendingUnsorted=ready.filter(({line})=>{
    const proposed=suggestRegionalDocumentClassification(line,region);
    return proposed===null||proposed.category==='unsorted';
  }).length;
  const suggested=ready.filter(({index})=>{
    const row=draft[index]??initialRow(index);
    // Only fully prepared, unflagged, source-dated rows can be bulk-selected.
    return risks[index]?.bulkSafe===true&&Boolean(row.date===document.lines[index].date&&row.kind&&row.category&&allowedDocumentCategories(row.kind).includes(row.category));
  });
  const selected=document.lines.map((_,i)=>i).filter(i=>draft[i]?.checked&&!applied.has(i));
  const visibleRows=document.lines.map((line,index)=>({line,index})).filter(({index})=>view==='all'||selected.includes(index));
  const canApply=currency==='ZAR'&&!currencyReviewRequired;
  const prepared=document.lines.map((_,i)=>({index:i,proposal:preparedDocumentReview(document,i,region)}))
    .filter((item):item is {index:number;proposal:NonNullable<typeof item.proposal>}=>
      item.proposal!==null&&risks[item.index]?.bulkSafe===true);
  const clearFlaggedSelections=(previous:Record<number,ReviewRow>)=>
    Object.fromEntries(Object.entries(previous).map(([index,row])=>[
      index,risks[Number(index)]?.bulkSafe?row:{...row,checked:false}
    ])) as Record<number,ReviewRow>;
  const selectPrepared=()=>{
    if(!canApply)return;
    setDraft(old=>{
      const next=clearFlaggedSelections(old);
      for(const {index,proposal} of prepared){
        next[index]={checked:true,date:proposal.date,kind:proposal.kind,category:proposal.category};
      }
      return next;
    });
    setView('selected');setError('');setFeedback('');
  };
  const change=(index:number,fields:Partial<ReviewRow>)=>{
    setDraft(old=>{
      const previous=old[index]??initialRow(index);
      return {...old,[index]:{...previous,...fields}};
    });
    setError('');setFeedback('');
  };
  function submit(){
    setError('');setFeedback('');
    if(!canApply){
      setError('Review the workspace currency first. This importer labels all extracted R amounts as ZAR and does not convert other currencies.');
      return;
    }
    const manualRisks=selected.map(i=>risks[i]).filter(r=>r&&(
      r.matchesApproved||r.repeatedInFile||r.outsideReportingPeriod||r.categoryConflict));
    const decisions:ReviewedLedgerDecision[]=selected.map(i=>({
      lineIndex:i,date:draft[i].date,
      kind:draft[i].kind as ExpenseKind,
      category:draft[i].category as ExpenseCategory
    }));
    try{
      assertDocumentApprovalDates(document,decisions);
      const revised=applyReviewedDocumentToLedger(document,entries,decisions,currency);
      if(manualRisks.length>0&&!window.confirm(
        'ADDITIONAL RECONCILIATION REVIEW: '+manualRisks.length+
        ' selected line(s) may repeat another payment, disagree with the source reporting period, or conflict with past approved categories. '+
        'Inspect the original file and linked transactions. Similar payments can be legitimate, but no entries are merged automatically. '+
        'Continue with these specifically reviewed exceptions?'
      ))return;
      if(!window.confirm(
        'Record '+decisions.length+' owner-approved transaction(s) in your encrypted Spend ledger? '+
        'Source dates and amounts are preserved. These are not bank-reconciled entries. '+
        'Recorded cycle totals and local Assistant summaries will change; Debt Plan balances, bank accounts and orders will not.'
      ))return;
      onApply(revised);
      setDraft({});
      setFeedback(decisions.length+' approved line(s) added to Spend. Open Monthly Expenses and select the relevant 26th–25th salary cycle. These are not confirmed bank balances; export an encrypted vault backup after auto-save.');
    }catch(e){setError(e instanceof Error?e.message:'Cannot apply these reviewed document lines.');}
  }
  return <>
    <button type="button" className="mt-3 flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3 text-[13px] font-semibold" onClick={()=>{setView(selected.length?'selected':'all');dialog.current?.showModal();}}>
      <span>Review and add to Spend</span><span>{applied.size} posted</span>
    </button>
    <dialog ref={dialog} aria-label="Full-screen document transaction review" className="fixed inset-0 m-0 h-[100dvh] max-h-none w-full max-w-none overflow-hidden border-0 bg-background p-0 text-foreground" onClick={event=>event.stopPropagation()}>
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-border bg-card px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))]">
        <div className="flex items-center justify-between gap-3"><h2 className="text-base font-bold">Review transactions</h2><button type="button" autoFocus className="min-h-11 rounded-xl border border-border px-3 text-[13px] font-semibold" onClick={()=>dialog.current?.close()}>Done</button></div>
        <p className="truncate text-xs text-muted-foreground">{maskDocumentPII(document.label)} · {applied.size} posted</p>
      </header>
      <div data-testid="document-review-scroll" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
    <details className="rounded-xl border border-border bg-card px-3 py-2"><summary className="min-h-11 cursor-pointer text-[13px] font-semibold">Source details and review safeguards</summary>
    <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
      Explicit transaction dates are populated automatically; no duplicate date entry is needed.
      You can prepare clear source-labelled rows together and approve once to record them.
      Source direction is taken from the document's explicitly labelled or signed transactions; check it before approving. Recognized merchants receive a suggested category. Unknown categories stay Unsorted, and you may label them later in Spend. Transfers, refunds and unclear directions need human review; no unapproved row affects your budget.
    </p>
    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Unreviewed historical money movements">
      {[
        ['Unreviewed credits',showMoney(pendingCredits)],
        ['Unreviewed debits',showMoney(pendingDebits)],
        ['Unknown direction',String(pendingUnclear)+' row(s)'],
        ['Unsorted to review',String(pendingUnsorted)+' row(s)']
      ].map(([label,value])=><div key={label} className="rounded-lg border border-border bg-background p-2.5">
        <p className="text-[10px] text-muted-foreground">{label}</p>
        <p className="mt-1 break-words text-[12px] font-bold">{value}</p>
      </div>)}
    </div>
    <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
      These are unapproved document excerpts, potentially including repeated or future-dated rows. They are not bank-verified balances or recorded Spend totals.
    </p>
    {currency!=='ZAR'||currencyReviewRequired?
      <p role="alert" className="mt-2 text-[11px] font-semibold text-destructive">
        Your currency needs review. This importer does not know whether the source
        document uses a currency other than ZAR. Verify currency before adding.
      </p>:null}
    <div className="mt-3 rounded-xl border border-border bg-muted/35 p-3 text-[11px] leading-5">
      <strong className="block text-foreground">Source date coverage</strong>
      <p className="mt-1 text-muted-foreground">{timeContextLabel(sourceTimeContext(document))} · {sourceTimeContext(document)?.basis==='explicit-period'?'Explicit statement/reporting period':sourceTimeContext(document)?.basis==='dated-rows'?'Range of dated transaction rows':sourceTimeContext(document)?.basis==='explicit-as-of'?'Document as-of date only':'No source reporting period'}</p>
      {sourceTimeContext(document)?.asOf&&<p className="mt-1 text-muted-foreground">Historical document as of {sourceTimeContext(document)?.asOf} · not a current balance</p>}
      <p className="mt-1 text-muted-foreground">Reporting periods do not date individual undated transactions. No unapproved amounts affect Spend.</p>
    </div>
    {(reconciliation.matchesApproved>0||reconciliation.repeatedInFile>0||
      reconciliation.outsideReportingPeriod>0||reconciliation.futureDated>0||
      reconciliation.categoryConflicts>0)&&
      <div role="status" className="mt-3 rounded-xl border border-border bg-muted/45 p-3 text-[11px] leading-5">
        <strong className="block font-semibold text-foreground">Reconciliation checks before recording</strong>
        <p className="mt-1 text-muted-foreground">
          {reconciliation.matchesApproved} match approved entries · {reconciliation.repeatedInFile} repeated inside this file ·
          {' '}{reconciliation.outsideReportingPeriod} outside the stated period · {reconciliation.futureDated} future-dated ·
          {' '}{reconciliation.categoryConflicts} category conflicts.
        </p>
        <p className="mt-1 text-muted-foreground">
          Flagged rows are excluded from both bulk-selection shortcuts. You can inspect and select them individually,
          except future-dated transactions, which must not enter historical Spend.
          Nothing is merged, deleted or posted automatically.
        </p>
      </div>}
    </details>
    {prepared.length>0&&<button type="button" disabled={!canApply} onClick={selectPrepared}
      className="mt-3 min-h-11 w-full rounded-xl border border-primary/30 bg-primary/10 px-3 text-[12px] font-semibold disabled:opacity-40">
      Prepare {prepared.length} unflagged dated transaction(s) for one approval
    </button>}
    {suggested.length>0&&<button type="button" disabled={!canApply}
      className="mt-2 min-h-11 rounded-xl border border-border px-3 text-[12px] font-semibold disabled:opacity-40"
      onClick={()=>{
        setDraft(old=>({...clearFlaggedSelections(old),
          ...Object.fromEntries(suggested.map(({index})=>[
            index,{...(old[index]??initialRow(index)),checked:true}
          ]))}));
        setView('selected');setError('');setFeedback('');
      }}>
      Select {suggested.length} suggested transactions
    </button>}
    <div className="mt-3 flex flex-wrap gap-2" aria-label="Transaction review view">
      <button type="button" aria-pressed={view==='all'} className="min-h-11 rounded-lg border border-border px-3 text-xs font-semibold aria-pressed:bg-primary/10" onClick={()=>setView('all')}>All rows ({document.lines.length})</button>
      <button type="button" aria-pressed={view==='selected'} className="min-h-11 rounded-lg border border-border px-3 text-xs font-semibold aria-pressed:bg-primary/10" onClick={()=>setView('selected')}>Selected ({selected.length})</button>
    </div>
    <div className="mt-3 space-y-2" data-testid="document-review-rows">
      {visibleRows.length===0&&<p role="status" className="rounded-xl border border-border p-4 text-sm">No selected transactions. Return to All rows to select individual entries.</p>}
      <PagedRows key={view} items={visibleRows} label="document review rows" render={({line,index})=>{
        const already=applied.has(index);
        const risk=risks[index];
        const categoryConflict=categoryConflicts.get(index);
        const blocked=documentRowBlockReason(document,line);
        const unusable=line.amount===null||line.amount===0||Boolean(blocked)||Boolean(risk?.futureDated);
        const row=draft[index]??initialRow(index);
        const proposal=preparedDocumentReview(document,index,region);
        const options=row.kind?allowedDocumentCategories(row.kind):[];
        return <div key={index} className={`rounded-xl border bg-background p-3 ${row.checked ? 'border-primary/40 shadow-sm' : 'border-border'}`}>
          <label className="flex items-start gap-2 text-[12px] font-semibold">
            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0"
              disabled={already||unusable||!canApply} checked={already||row.checked}
              onChange={e=>change(index,{checked:e.target.checked})}/>
            <span className="min-w-0 break-words">
              Line {index+1}: {maskDocumentPII(line.label)} · {showMoney(line.amount)}
              <span className="block text-[11px] font-normal text-muted-foreground">
                {already?(blocked?'Previously posted · review in Spend':'Already added to Spend'):blocked??(risk?.futureDated?'Future-dated: cannot record':unusable?'Amount unknown or zero':
                  (line.direction==='incoming'?'Credit':line.direction==='outgoing'?'Debit':'Direction unclear')+
                  (row.kind&&row.category?' · '+EXPENSE_KINDS.find(k=>k.value===row.kind)?.label+
                    ' · '+EXPENSE_CATEGORIES.find(c=>c.value===row.category)?.label:''))}
              </span>
            </span>
          </label>
          {risk?.matchesApproved&&!already&&<p className="mt-2 pl-6 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            Possible duplicate of an already approved transaction. Compare the source before manually selecting this row.
          </p>}
          {risk?.repeatedInFile&&!already&&<p className="mt-2 pl-6 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            Repeated date, description, amount and direction elsewhere in this file. Check for a genuine second payment.
          </p>}
          {risk?.outsideReportingPeriod&&!already&&<p className="mt-2 pl-6 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            This transaction date is outside the document's explicitly stated reporting period. Verify the source date before manual approval.
          </p>}
          {risk?.futureDated&&!already&&<p role="alert" className="mt-2 pl-6 text-[11px] font-semibold text-destructive">
            Future-dated payment: cannot record as completed historical Spend. Confirm the source date and re-import a corrected document.
          </p>}
          {categoryConflict&&!already&&!unusable&&<p role="status"
            className="mt-2 pl-6 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            Category needs review: {categoryConflict.count} previously approved matching entries
            used {categoryConflict.category}. The new import suggests a different category.
            Excluded from bulk Prepare; choose the category yourself before recording.
          </p>}
          {line.date&&<p className="mt-1 pl-6 text-[11px] text-muted-foreground">Transaction date extracted from file: <strong className="text-foreground">{line.date}</strong> · no date entry needed</p>}
          {!line.date&&<p className="mt-1 pl-6 text-[11px] text-muted-foreground">No transaction date extracted from this row. The document period is not a substitute.</p>}
          {proposal&&!already&&!unusable&&<p className="mt-1 pl-6 text-[10px] text-muted-foreground">Prepared classification: {proposal.kind} · {proposal.category}. {proposal.explanation}. Confirm before recording.</p>}
          {!already&&!unusable&&row.checked&&<div className="mt-3 grid gap-2 sm:grid-cols-3">
            {line.date?<div className="text-[11px] font-semibold">Source payment date<p className="mt-1 rounded-lg border border-border bg-muted/35 px-3 py-3 text-[12px]">{line.date}</p></div>:
            <label className="text-[11px] font-semibold">
              Missing transaction date · enter only if source proves it
              <input aria-label={'Date for imported line '+(index+1)}
                type="date" value={row.date}
                onChange={e=>change(index,{date:e.target.value})}
                className="mt-1 min-h-11 w-full rounded-lg border border-input bg-background px-2 text-[16px]"/>
            </label>}
            <label className="text-[11px] font-semibold">
              Transaction type
              <select aria-label={'Type for imported line '+(index+1)}
                value={row.kind}
                onChange={e=>change(index,{kind:e.target.value as ExpenseKind,category:e.target.value?'unsorted':''})}
                className="mt-1 min-h-11 w-full rounded-lg border border-input bg-background px-2 text-[13px]">
                <option value="">Choose type</option>
                {EXPENSE_KINDS.map(k=><option key={k.value} value={k.value}>{k.label}</option>)}
              </select>
            </label>
            <label className="text-[11px] font-semibold">
              Category
              <select aria-label={'Category for imported line '+(index+1)}
                disabled={!row.kind} value={row.category}
                onChange={e=>change(index,{category:e.target.value as ExpenseCategory})}
                className="mt-1 min-h-11 w-full rounded-lg border border-input bg-background px-2 text-[13px]">
                <option value="">Choose category</option>
                {EXPENSE_CATEGORIES.filter(c=>options.includes(c.value))
                  .map(c=><option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </label>
          </div>}
        </div>;
      }}/>
    </div>
    </div>
    <footer className="shrink-0 border-t border-border bg-card px-4 pt-2 pb-[max(12px,env(safe-area-inset-bottom))]">
    <p aria-live="polite" className="text-[11px] leading-5 text-muted-foreground">
      {selected.length} selected; {ready.length} available to review, {pendingUnsorted} uncategorized. This shows only
      extracted lines, not the full file. Imported entries do not update lender
      balances, current cash or the private desktop's document inventory.
    </p>
    <button type="button" disabled={selected.length===0||!canApply}
      onClick={submit}
      className="mt-2 min-h-12 w-full rounded-xl bg-primary px-3 text-[12px] font-semibold text-primary-foreground disabled:opacity-40">
      Approve and record {selected.length} selected source transaction(s)
    </button>
    {error&&<p role="alert" className="mt-2 text-[12px] text-destructive">{error}</p>}
    {feedback&&<p role="status" className="mt-2 text-[12px] text-muted-foreground">{feedback}</p>}
    </footer>
    </div>
    </dialog>
  </>;
}
