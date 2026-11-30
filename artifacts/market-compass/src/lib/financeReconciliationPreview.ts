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
