/** Read-only initial reconciliation preview. Never creates an outbox, resolves
 * conflicts, moves money, or changes either history. Duplicate fingerprints
 * are evidence for owner review, not proof that two payments are identical. */
import type {FinanceSnapshot} from './financeSyncClient.ts';
import {outboxStatus,type FinanceWorkspace} from './financeOutbox.ts';
import type {ExpenseEntry} from './monthlyExpenses.ts';
import {validateExpenseEntry} from './monthlyExpenses.ts';
const normalized=(s:string)=>s.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
const canonical=(v:unknown):unknown=>Array.isArray(v)?v.map(canonical):v!==null&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,value])=>[k,canonical(value)])):v;
const same=(a:unknown,b:unknown)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const rowKey=(x:ExpenseEntry)=>JSON.stringify([x.date,x.currency,x.kind,Math.round(x.amount*100),normalized(x.description)]);
function index<T extends {id:string}>(rows:readonly T[],limit:number){
 if(!Array.isArray(rows)||rows.length>limit)throw Error('Finance history requires manual review.');
 const map=new Map<string,T>();
 for(const x of rows){if(!x||typeof x.id!=='string'||!/^[A-Za-z0-9_.:-]{1,120}$/.test(x.id)||map.has(x.id))throw Error('Finance history requires manual review.');map.set(x.id,x);}
 return map;
}
function inspect<T extends {id:string}>(local:readonly T[],remote:readonly T[],key:(x:T)=>string,limit:number){
 const a=index(local,limit),b=index(remote,limit);
 const localOnly:T[]=[],remoteOnly:T[]=[],conflictingIds:string[]=[];
 let matched=0;
 for(const [id,x] of a){const y=b.get(id);if(!y)localOnly.push(x);else if(same(x,y))matched++;else conflictingIds.push(id);}
 for(const [id,x] of b)if(!a.has(id))remoteOnly.push(x);
 // Index both variants of conflicting IDs, but count identical IDs only once
 // in each fingerprint group. This also detects pre-existing same-side overlaps.
 const groups=new Map<string,Set<string>>();
 for(const x of [...local,...remote]){
  const k=key(x),ids=groups.get(k)??new Set<string>();ids.add(x.id);groups.set(k,ids);
 }
 const possibleDuplicates=[...groups.values()].filter(ids=>ids.size>1).map(ids=>[...ids].sort());
 const blocked=new Set([...conflictingIds,...possibleDuplicates.flat()]);
 return {matched,localOnly,remoteOnly,conflictingIds,possibleDuplicates,
  unambiguousLocal:localOnly.filter(x=>!blocked.has(x.id)),
  unambiguousRemote:remoteOnly.filter(x=>!blocked.has(x.id))};
}
export function previewFinanceReconciliation(local:FinanceWorkspace,remote:FinanceSnapshot){
 if(!/^[a-f0-9]{32}$/.test(remote.authorityId)||!Number.isSafeInteger(remote.revision)||remote.revision<0)throw Error('Invalid authority snapshot.');
 for(const x of [...local.expenseEntries,...remote.rows]){validateExpenseEntry(x);if(!Number.isFinite(Date.parse(x.recordedAt))||Math.round(x.amount*100)/100!==x.amount)throw Error('Finance history requires manual review.');}
 const ledger=inspect(local.expenseEntries,remote.rows,rowKey,10000);
 const accounts=inspect(local.accounts,remote.accounts,x=>{
  if(typeof x.name!=='string'||!x.name.trim())throw Error('Finance account requires manual review.');
  return normalized(x.name);
 },200);
 const accountIds=new Set([...local.accounts,...remote.accounts].map(x=>x.id));
 const orphanIds=[...new Set([...local.expenseEntries,...remote.rows].filter(x=>x.debtAccountId&&!accountIds.has(x.debtAccountId)).map(x=>x.id))];
 const journal=outboxStatus(local.financeOutbox);
 const unsupportedCurrency=local.currency!=='ZAR'||[...local.expenseEntries,...remote.rows].some(x=>x.currency!=='ZAR');
 const requiresResolution=ledger.conflictingIds.length>0||accounts.conflictingIds.length>0||
  ledger.possibleDuplicates.length>0||accounts.possibleDuplicates.length>0||orphanIds.length>0||
  unsupportedCurrency||journal.pending>0||journal.needsReconciliation;
 // Counts only; no financial rows or credentials escape this review object.
 return {authorityId:remote.authorityId,revision:remote.revision,requiresResolution,unsupportedCurrency,
  pending:journal.pending,journalNeedsReview:journal.needsReconciliation,orphanCount:orphanIds.length,
  transactions:{matched:ledger.matched,localOnly:ledger.localOnly.length,remoteOnly:ledger.remoteOnly.length,conflicts:ledger.conflictingIds.length,possibleDuplicateGroups:ledger.possibleDuplicates.length,localCandidates:ledger.unambiguousLocal.length,remoteCandidates:ledger.unambiguousRemote.length},
  accounts:{matched:accounts.matched,localOnly:accounts.localOnly.length,remoteOnly:accounts.remoteOnly.length,conflicts:accounts.conflictingIds.length,possibleDuplicateGroups:accounts.possibleDuplicates.length,localCandidates:accounts.unambiguousLocal.length,remoteCandidates:accounts.unambiguousRemote.length}};
}

/** Private review only. The caller holds decisions in memory and must discard
 * them whenever either snapshot changes. No journal or authority mutation. */
export function financeConflictEvidence(local:FinanceWorkspace,remote:FinanceSnapshot){
 previewFinanceReconciliation(local,remote);
 function evidence<T extends {id:string}>(a:T[],b:T[],key:(x:T)=>string,limit:number){
  const left=index(a,limit),right=index(b,limit),details=inspect(a,b,key,limit);
  return {
   conflicts:details.conflictingIds.map(id=>({id,device:left.get(id)!,authority:right.get(id)!})),
   duplicates:details.possibleDuplicates.map(ids=>ids.map(id=>({id,device:left.get(id)??null,authority:right.get(id)??null})))
  };
 }
 return {transactions:evidence(local.expenseEntries,remote.rows,rowKey,10000),
  accounts:evidence(local.accounts,remote.accounts,x=>normalized(x.name),200)};
}
export type FinanceSourceChoice={id:string;collection:'transactions'|'accounts';source:'device'|'authority'};
/** Preview same-ID choices only. Independent-ID duplicates are never dropped;
 * this intentionally does not authorize a baseline, even if all choices are made. */
export function previewFinanceSourceChoices(local:FinanceWorkspace,remote:FinanceSnapshot,choices:readonly FinanceSourceChoice[]){
 const evidence=financeConflictEvidence(local,remote);
 const allowed=new Set([...evidence.transactions.conflicts.map(x=>'transactions:'+x.id),...evidence.accounts.conflicts.map(x=>'accounts:'+x.id)]);
 const chosen=new Map<string,'device'|'authority'>();
 for(const c of choices){
  const k=c.collection+':'+c.id;
  if(!allowed.has(k)||chosen.has(k)||!['device','authority'].includes(c.source))throw Error('Invalid reconciliation choice.');
  chosen.set(k,c.source);
 }
 function selected<T extends {id:string}>(collection:'transactions'|'accounts',a:T[],b:T[]){
  const combined=new Map(b.map(x=>[x.id,x]));
  for(const x of a){
   const k=collection+':'+x.id;
   if(!allowed.has(k)||chosen.get(k)==='device')combined.set(x.id,x);
   else if(!chosen.has(k))combined.delete(x.id); // unresolved: omit only from the illustrative draft
  }
  return [...combined.values()];
 }
 const rows=selected('transactions',local.expenseEntries,remote.rows),accounts=selected('accounts',local.accounts,remote.accounts);
 const draft:FinanceWorkspace={...local,expenseEntries:rows,accounts};
 const check=previewFinanceReconciliation(draft,{...remote,rows,accounts});
 return {chosen:chosen.size,unresolved:allowed.size-chosen.size,transactionCount:rows.length,accountCount:accounts.length,
  remainingDuplicateTransactions:check.transactions.possibleDuplicateGroups,remainingDuplicateAccounts:check.accounts.possibleDuplicateGroups,
  unresolvedDebtLinks:check.orphanCount,journalNeedsReview:check.pending>0||check.journalNeedsReview,
  unsupportedCurrency:check.unsupportedCurrency,canCommit:false as const};
}
