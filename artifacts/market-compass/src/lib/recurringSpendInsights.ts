/** Read-only recurring-spend candidates. Three dated, approved observations
 * are required. Never turn patterns into obligations or posted transactions.
 */
import {salaryCycle,validateExpenseEntry,type ExpenseEntry} from './monthlyExpenses.ts';
import {recurringDisplayLabel} from './historicalRecurring.ts';

export type RecurringSpendCandidate={
  key:string;label:string;category:string;currency:string;
  lastDate:string;observedCount:number;minAmount:number;maxAmount:number;
  recentAmount:number;dateWindowDays:number;
  sourceIds:string[];confidence:'observed-pattern';
};
const day=(value:string)=>Date.parse(value+'T00:00:00.000Z')/86400000;
const cleanLabel=(value:string)=>recurringDisplayLabel(String(value||'').replace(/\b\d[\d -]{6,}\d\b/g,'[masked]')
  .replace(/[<>]/g,'').replace(/\s+/g,' ').trim()).slice(0,70);
const keyFor=(entry:ExpenseEntry)=>cleanLabel(entry.description).toLowerCase()
  .replace(/\b(?:debit|check|payment|pos|eft|purchase)\b/g,'').replace(/\s+/g,' ').trim();
const safe=(entry:ExpenseEntry)=>{try{validateExpenseEntry(entry);return true;}catch{return false;}};

/** Includes *observed* outflows only, without a bank sync or future debit claim. */
export function recurringSpendCandidates(entries:readonly ExpenseEntry[],asOf:string,currency='ZAR'):RecurringSpendCandidate[]{
  salaryCycle(asOf);
  const groups=new Map<string,ExpenseEntry[]>();
  const seen=new Set<string>();
  for(const entry of Array.isArray(entries)?entries:[]){
    if(!safe(entry)||entry.date>asOf||entry.currency!==currency||
      !['expense','debt-payment'].includes(entry.kind)||entry.amount<=0)continue;
    const key=keyFor(entry);
    if(key.length<4||key==='[masked]')continue;
    if(seen.has(entry.id))continue;
    seen.add(entry.id);
    const account=entry.debtAccountId?['id',entry.debtAccountId]:entry.accountLabel?.trim()?['label',entry.accountLabel.trim().normalize('NFKC').toLowerCase()]:['unknown'];
    const grouped=JSON.stringify([key,entry.kind,entry.category,account]);
    const group=groups.get(grouped);if(group)group.push(entry);else groups.set(grouped,[entry]);
  }
  const out:RecurringSpendCandidate[]=[];
  for(const [key,records] of groups){
    const byCycle=new Map<string,ExpenseEntry[]>();
    for(const entry of records){
      const c=salaryCycle(entry.date).start;
      const group=byCycle.get(c);if(group)group.push(entry);else byCycle.set(c,[entry]);
    }
    const ordered=[...byCycle.entries()].sort(([a],[b])=>b.localeCompare(a));
    // The three latest cycles must be consecutive and uniquely observed.
    if(ordered.length<3||ordered.slice(0,3).some(([,items])=>items.length!==1))continue;
    const three=ordered.slice(0,3);
    const cycleMonth=(start:string)=>Number(start.slice(0,4))*12+Number(start.slice(5,7));
    if(cycleMonth(three[0][0])-cycleMonth(three[1][0])!==1||
       cycleMonth(three[1][0])-cycleMonth(three[2][0])!==1)continue;
    const observations=three.map(([cycle,[entry]])=>({entry,offset:day(entry.date)-day(cycle)}));
    const positions=observations.map(x=>x.offset);
    const spread=Math.max(...positions)-Math.min(...positions);
    if(spread>4)continue;
    const amounts=observations.map(x=>x.entry.amount);
    const min=Math.min(...amounts),max=Math.max(...amounts);
    if(min<=0||max>min*1.2)continue;
    const newest=observations[0].entry;
    out.push({key,label:cleanLabel(newest.description),category:newest.category,
      currency, lastDate:newest.date,observedCount:3,
      minAmount:min,maxAmount:max,recentAmount:newest.amount,
      dateWindowDays:spread,sourceIds:observations.map(x=>x.entry.id),
      confidence:'observed-pattern'});
  }
  return out.sort((a,b)=>b.recentAmount-a.recentAmount||a.label.localeCompare(b.label)).slice(0,8);
}

/** Less-certain repeated expenses are review prompts, never established bills.
 * Recent distinct salary cycles are required. Separate account evidence and
 * multiple same-cycle observations are not silently combined. */
export type RecurringPaymentReview=Omit<RecurringSpendCandidate,'confidence'> & {
 confidence:'observed-pattern'|'needs-review';currentCycleObserved:boolean;reason:string;
};
export function recurringPaymentReviews(entries:readonly ExpenseEntry[],asOf:string,currency='ZAR'):RecurringPaymentReview[]{
 const current=salaryCycle(asOf).start;
 const strong=recurringSpendCandidates(entries,asOf,currency).map(item=>({...item,currentCycleObserved:salaryCycle(item.lastDate).start===current,reason:'Three consecutive cycles with comparable timing and amounts.'}));
 const keys=new Set(strong.map(item=>item.key)),seen=new Set<string>(),groups=new Map<string,ExpenseEntry[]>();
 for(const entry of entries){
  if(!safe(entry)||entry.date>asOf||entry.currency!==currency||!['expense','debt-payment'].includes(entry.kind)||entry.amount<=0||seen.has(entry.id))continue;
  seen.add(entry.id);
  const key=keyFor(entry);
  if(key.length<4||key==='[masked]')continue;
  const account=entry.debtAccountId?['id',entry.debtAccountId]:entry.accountLabel?.trim()?['label',entry.accountLabel.trim().normalize('NFKC').toLowerCase()]:['unknown'];
  const groupKey=JSON.stringify([key,entry.kind,entry.category,account]);
  if(keys.has(groupKey))continue;
  const group=groups.get(groupKey);if(group)group.push(entry);else groups.set(groupKey,[entry]);
 }
 const review:RecurringPaymentReview[]=[];
 const month=(start:string)=>Number(start.slice(0,4))*12+Number(start.slice(5,7));
 for(const [key,records] of groups){
  const byCycle=new Map<string,ExpenseEntry[]>();
  for(const entry of records){
   const cycle=salaryCycle(entry.date).start,group=byCycle.get(cycle);
   if(group)group.push(entry);else byCycle.set(cycle,[entry]);
  }
  const ordered=[...byCycle.entries()].sort(([a],[b])=>b.localeCompare(a)).slice(0,3);
  if(ordered.length<2||ordered.some(([,rows])=>rows.length!==1)||month(current)-month(ordered[0][0])>2)continue;
  const newest=ordered[0][1][0],amounts=ordered.map(([,rows])=>rows[0].amount);
  const offsets=ordered.map(([cycle,[row]])=>day(row.date)-day(cycle));
  const spread=Math.max(...offsets)-Math.min(...offsets);
  review.push({key,label:cleanLabel(newest.description),category:newest.category,currency,lastDate:newest.date,
   observedCount:ordered.length,minAmount:Math.min(...amounts),maxAmount:Math.max(...amounts),recentAmount:newest.amount,
   dateWindowDays:spread,sourceIds:ordered.map(([,rows])=>rows[0].id),confidence:'needs-review',
   currentCycleObserved:ordered[0][0]===current,reason:ordered.length===2?'Two observed cycles; more evidence needed.':'Timing, amounts or cycle continuity differ; review before treating as recurring.'});
 }
 return [...strong,...review.sort((a,b)=>b.lastDate.localeCompare(a.lastDate)||b.recentAmount-a.recentAmount).slice(0,12)];
}
