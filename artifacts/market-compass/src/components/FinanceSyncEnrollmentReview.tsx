import {useEffect,useRef,useState} from 'react';
import {currentAssistantEdition} from '@/lib/assistantEdition';
import {createFinanceSyncClient,ledgerEndpoint,type FinanceSnapshot,type PreparedFinanceMutation,type SyncReceipt} from '@/lib/financeSyncClient';
import {enrollmentComparison,type SyncWorkspace} from '@/lib/financeSyncState';
import {previewFinanceReconciliation,financeConflictEvidence,previewFinanceSourceChoices,type FinanceSourceChoice} from '@/lib/financeReconciliationPreview';

import {previewRemoteDeletion} from '@/lib/financeDeletionReview';
type DeletionPreview=Awaited<ReturnType<typeof previewRemoteDeletion>>;
type Comparison=ReturnType<typeof enrollmentComparison>;
type Reconciliation=ReturnType<typeof previewFinanceReconciliation>;
export default function FinanceSyncEnrollmentReview({workspace,onEnroll,onSend,autoState,onStartAuto,onStopAuto,onRetryAuto,onApplyDeletion}:{workspace:SyncWorkspace;
 onApplyDeletion:(credential:string,approval:{reviewDigest:string;documentsReviewed:boolean},permission:()=>boolean)=>Promise<{status:'reviewed-deletion-saved';revision:number}>;
 autoState:'stopped'|'paused'|'waiting'|'running'|'retrying'|'review';onStartAuto:(credential:string)=>void;onStopAuto:()=>void;onRetryAuto:()=>void;
 onEnroll:(remote:FinanceSnapshot)=>Promise<void>;
 onSend:(send:(op:PreparedFinanceMutation)=>Promise<SyncReceipt>)=>Promise<{status:'idle'|'acknowledged';revision:number}>;
}){
 const [credential,setCredential]=useState('');
 const [busy,setBusy]=useState(false);
 const [report,setReport]=useState<{comparison:Comparison;reconciliation:Reconciliation;revision:number;remote:FinanceSnapshot}|null>(null);
 const [message,setMessage]=useState('');
 const [choices,setChoices]=useState<FinanceSourceChoice[]>([]);
 const [actionBusy,setActionBusy]=useState(false);
 const [actionMessage,setActionMessage]=useState('');
 const [deletion,setDeletion]=useState<{preview:DeletionPreview;remote:FinanceSnapshot;local:SyncWorkspace}|null>(null);
 const [documentsReviewed,setDocumentsReviewed]=useState(false);
 const [changesReviewed,setChangesReviewed]=useState(false);
 const mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const requestId=useRef(0);
 const latest=useRef(workspace);latest.current=workspace;
 const edition=currentAssistantEdition();
 const autoEnabled=autoState!=='stopped';
 let supported=false;
 try{ledgerEndpoint(edition,window.location.origin);supported=true;}catch{/* Never send credentials from preview or unapproved origins. */}
 useEffect(()=>()=>{requestId.current++;},[]);
 useEffect(()=>{requestId.current++;setBusy(false);setReport(null);setChoices([]);setMessage('');},[workspace.expenseEntries,workspace.accounts,workspace.financeOutbox,workspace.currency]);
 useEffect(()=>{setDeletion(null);setDocumentsReviewed(false);setChangesReviewed(false);},[workspace,autoState]);
 const deletionCurrent=deletion!==null&&deletion.local===workspace&&!autoEnabled;
 async function reviewDeletion(){
  if(!supported||busy||actionBusy||autoEnabled||!workspace.financeSync||!/^[A-Za-z0-9_-]{64,128}$/.test(credential))return;
  const local=latest.current,id=++requestId.current,token=credential;
  setCredential('');setActionBusy(true);setActionMessage('');setDeletion(null);setReport(null);setDocumentsReviewed(false);setChangesReviewed(false);
  const active=()=>mounted.current&&requestId.current===id&&latest.current===local&&document.visibilityState==='visible';
  try{
   const client=createFinanceSyncClient({edition,pageOrigin:window.location.origin,credential:token,canRequest:active});
   const status=await client.status(),remote=await client.pull(status);
   if(!active())return;
   const preview=await previewRemoteDeletion(local,remote);
   if(active())setDeletion({preview,remote,local});
  }catch{if(mounted.current)setActionMessage('Deletion preview unavailable. Check for pending edits, a newer remote revision and the private connection. Nothing was changed.');}
  finally{if(mounted.current)setActionBusy(false);}
 }
 async function applyDeletion(){
  if(!supported||busy||actionBusy||!deletionCurrent||!deletion||!deletion.preview.canApprove||!changesReviewed||
   (deletion.preview.documentReviewCount>0&&!documentsReviewed)||!/^[A-Za-z0-9_-]{64,128}$/.test(credential))return;
  const reviewed=deletion,token=credential;
  if(!window.confirm('Apply this exact reviewed financial revision? Removed records leave the active ledger, but the previous baseline is retained in encrypted recovery.'))return;
  setCredential('');setActionBusy(true);setActionMessage('');
  const permission=()=>mounted.current&&document.visibilityState==='visible';
  try{
   if(latest.current!==reviewed.local)throw Error('Review changed');
   const result=await onApplyDeletion(token,{reviewDigest:reviewed.preview.reviewDigest,documentsReviewed},permission);
   if(mounted.current){setDeletion(null);setActionMessage('Reviewed revision '+result.revision+' saved with encrypted recovery.');}
  }catch{if(mounted.current)setActionMessage('Deletion save not confirmed. Compare again and check the encrypted save status.');}
  finally{if(mounted.current)setActionBusy(false);}
 }
 async function compare(){
  if(!supported||busy||actionBusy||autoEnabled||!/^[A-Za-z0-9_-]{64,128}$/.test(credential))return;
  const snapshot=latest.current;
  const id=++requestId.current;
  const token=credential;
  // Credential is neither a banking password nor part of the workspace.
  // Clear the field immediately; use only this invocation's memory.
  setCredential('');setBusy(true);setDeletion(null);setReport(null);setChoices([]);setMessage('');
  try{
   const client=createFinanceSyncClient({edition,pageOrigin:window.location.origin,credential:token,canRequest:()=>mounted.current&&requestId.current===id});
   const status=await client.status();
   if(requestId.current!==id)return;
   const remote=await client.pull(status);
   if(requestId.current!==id)return;
   const current=latest.current;
   if(current.expenseEntries!==snapshot.expenseEntries||current.accounts!==snapshot.accounts||
     current.financeOutbox!==snapshot.financeOutbox||current.currency!==snapshot.currency){
    setMessage('Local records changed during comparison. Compare again.');return;
   }
   setReport({comparison:enrollmentComparison(snapshot,remote),reconciliation:previewFinanceReconciliation(snapshot,remote),revision:remote.revision,remote});
   setMessage('Read-only comparison complete. No records uploaded or changed.');
  }catch{
   if(requestId.current===id)setMessage('Comparison unavailable. Check the approved private connection and ledger credential. Existing local records are unchanged.');
  }finally{if(requestId.current===id)setBusy(false);}
 }
 async function enroll(){
  if(!supported||busy||actionBusy||autoEnabled||!report||report.comparison.requiresReview||report.reconciliation.requiresResolution||workspace.financeSync)return;
  setActionBusy(true);setActionMessage('');
  try{await onEnroll(report.remote);if(mounted.current)setActionMessage('Matching baseline enrolled and saved in the encrypted workspace.');}
  catch{if(mounted.current)setActionMessage('Enrollment not confirmed. Check save status and compare again.');}
  finally{if(mounted.current)setActionBusy(false);}
 }
 async function send(){
  if(!supported||busy||actionBusy||autoEnabled||!workspace.financeSync||!/^[A-Za-z0-9_-]{64,128}$/.test(credential))return;
  const token=credential;setCredential('');setActionBusy(true);setActionMessage('');
  try{
   const client=createFinanceSyncClient({edition,pageOrigin:window.location.origin,credential:token,canRequest:()=>mounted.current});
   const result=await onSend(op=>client.send(op));
   if(mounted.current)setActionMessage(result.status==='idle'?'No pending batch to send. Remote updates have not been checked.':'One batch confirmed on HYPRBOX and acknowledgement saved locally. Revision '+result.revision+'.');
  }catch{if(mounted.current)setActionMessage('Synchronization not confirmed. Preserve pending changes; check the connection, save status and reconciliation requirements.');}
  finally{if(mounted.current)setActionBusy(false);}
 }
 return <details className="rounded-xl border border-border bg-card p-3" aria-label="Private ledger enrollment review">
  <summary className="flex min-h-11 cursor-pointer items-center text-[12px] font-bold">Compare with HYPRBOX</summary>
  <p className="mt-2 text-[11px] leading-5 text-muted-foreground">Preview enrollment by comparing this device's approved transactions and debt accounts against the encrypted private ledger. Comparison is read-only. Only matching histories can enroll; sending a saved batch requires a separate explicit action. Different histories require review.</p>
  {!supported?<p role="note" className="mt-2 text-[11px] font-semibold">Comparison is available only from the approved installed editions.</p>:<>
   <label className="mt-3 block text-[12px] font-semibold">Dedicated ledger credential
    <input type="password" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} maxLength={128}
     value={credential} disabled={busy||actionBusy||autoEnabled} onChange={e=>{setCredential(e.target.value);setReport(null);setMessage('');}} className="mt-1 block min-h-12 w-full rounded-xl border border-input bg-background px-3 text-[16px] font-normal"/>
   </label>
   <p className="mt-1 text-[11px] leading-5 text-muted-foreground">Use only the credential provisioned for this device. Never use a bank password or AI access key. It is not saved or sent to Compass AI.</p>
   <button type="button" disabled={busy||actionBusy||autoEnabled||!/^[A-Za-z0-9_-]{64,128}$/.test(credential)} onClick={()=>void compare()} className="mt-3 min-h-12 w-full rounded-xl bg-primary px-3 text-[12px] font-semibold text-primary-foreground disabled:opacity-40">{busy?'Comparing private records…':'Compare records (read only)'}</button>
  </>}
  {workspace.financeSync&&supported&&<div className="mt-3 rounded-xl border border-border p-3">
   <p className="text-[11px] font-semibold">Enrolled baseline · local revision {workspace.financeSync.revision}</p>
   <button type="button" disabled={busy||actionBusy||autoEnabled||!/^[A-Za-z0-9_-]{64,128}$/.test(credential)} onClick={()=>void send()} className="mt-2 min-h-12 w-full rounded-xl bg-primary px-3 text-[12px] font-semibold text-primary-foreground disabled:opacity-40">{actionBusy?'Waiting for encrypted save…':'Send one saved batch'}</button>
   <p className="mt-1 text-[11px] text-muted-foreground">Automatic mode sends saved financial batches and receives approved ledger updates. It pauses when offline or hidden and stops when you lock the vault. The credential stays in memory for this session only.</p>
   {!autoEnabled?<button type="button" disabled={busy||actionBusy||!/^[A-Za-z0-9_-]{64,128}$/.test(credential)} onClick={()=>{
    const token=credential;setCredential('');setReport(null);setActionMessage('');
    if(!window.confirm('Enable automatic financial synchronization for this unlocked session? Saved financial changes will be sent to HYPRBOX and matching remote updates received.'))return;
    try{onStartAuto(token);}catch{setActionMessage('Automatic synchronization could not start. Review enrollment and connection.');}
   }} className="mt-2 min-h-12 w-full rounded-xl border border-border px-3 text-[12px] font-semibold disabled:opacity-40">Enable automatic synchronization</button>:<>
    <p role="status" className="mt-2 text-[11px] font-semibold">Automatic synchronization: {autoState}</p>
    {autoState==='review'&&<button type="button" onClick={onRetryAuto} className="mt-2 min-h-12 w-full rounded-xl border border-border px-3 text-[12px] font-semibold">Retry after review</button>}
    <button type="button" onClick={onStopAuto} className="mt-2 min-h-12 w-full rounded-xl border border-border px-3 text-[12px] font-semibold">Stop automatic synchronization</button>
   </>}
  </div>}
  {workspace.financeSync&&supported&&!autoEnabled&&<div className="mt-3 rounded-xl border border-border p-3">
   <p className="text-[12px] font-semibold">Remote deletion review</p>
   <p className="text-[11px] text-muted-foreground">Review the entire newer revision, including additions and edits. No automatic removal.</p>
   <button type="button" disabled={busy||actionBusy||!/^[A-Za-z0-9_-]{64,128}$/.test(credential)} onClick={()=>void reviewDeletion()} className="mt-2 min-h-12 w-full rounded-xl border border-border px-3 text-[12px] font-semibold disabled:opacity-40">Preview remote deletions</button>
   {deletionCurrent&&deletion&&<div className="mt-2 space-y-2 text-[11px]">
    <p>Revision {deletion.remote.revision}: {deletion.preview.removedRows.length} removed transactions; {deletion.preview.removedAccounts.length} removed accounts; {deletion.preview.formerlyLinkedRows.length} affected historical debt links.</p>
    <p>Remaining orphan links: {deletion.preview.orphanRows.length}. Documents requiring review: {deletion.preview.documentReviewCount}.</p>
    <details><summary>Removed records</summary><pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify({transactions:deletion.preview.removedRows,accounts:deletion.preview.removedAccounts},null,2)}</pre></details>
    <details><summary>Complete incoming financial revision</summary><pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify({transactions:deletion.remote.rows,accounts:deletion.remote.accounts},null,2)}</pre></details>
    {!deletion.preview.canApprove&&<p role="alert">Blocked: unresolved account links or recovery storage capacity.</p>}
    <label className="flex gap-2"><input type="checkbox" checked={changesReviewed} onChange={e=>setChangesReviewed(e.target.checked)}/>I reviewed the complete incoming revision and removed records.</label>
    {deletion.preview.documentReviewCount>0&&<label className="flex gap-2"><input type="checkbox" checked={documentsReviewed} onChange={e=>setDocumentsReviewed(e.target.checked)}/>I reviewed the saved documents and potential dependencies.</label>}
    <p>Re-enter the dedicated credential above to apply. The prior financial baseline will be preserved in encrypted recovery.</p>
    <button type="button" disabled={busy||actionBusy||!deletion.preview.canApprove||!changesReviewed||(deletion.preview.documentReviewCount>0&&!documentsReviewed)||!/^[A-Za-z0-9_-]{64,128}$/.test(credential)} onClick={()=>void applyDeletion()} className="min-h-12 w-full rounded-xl border border-border px-3 font-semibold disabled:opacity-40">Apply reviewed revision</button>
   </div>}
  </div>}
  {actionMessage&&<p role="status" className="mt-2 text-[11px] leading-5">{actionMessage}</p>}
  {message&&<p role="status" className="mt-2 text-[11px] leading-5">{message}</p>}
  {report&&<div className="mt-3 rounded-xl border border-border p-3 text-[11px]" aria-label="Enrollment comparison result">
   <p className="font-bold">HYPRBOX revision {report.revision}</p>
   <div className="mt-2 grid grid-cols-2 gap-2">
    {([['Transactions',report.comparison.ledger],['Debt accounts',report.comparison.accounts]] as const).map(([label,value])=><div key={label} className="rounded-lg bg-muted/40 p-2">
     <p className="font-semibold">{label}</p><p>Matched: {value.matched}</p><p>Only on device: {value.localOnly}</p><p>Only on HYPRBOX: {value.remoteOnly}</p><p>Conflicting IDs: {value.conflicts}</p>
    </div>)}
   </div>
   <p className="mt-2">Pending local batches: {report.comparison.pending}</p>
   <div className="mt-2 rounded-lg border border-border p-2" aria-label="Initial reconciliation preview">
    <p className="font-semibold">Duplicate and debt-link review</p>
    <p>Possible duplicate transaction groups: {report.reconciliation.transactions.possibleDuplicateGroups}</p>
    <p>Possible duplicate debt account groups: {report.reconciliation.accounts.possibleDuplicateGroups}</p>
    <p>Unresolved debt-account links: {report.reconciliation.orphanCount}</p>
    <p>Unambiguous transaction candidates (device / HYPRBOX): {report.reconciliation.transactions.localCandidates} / {report.reconciliation.transactions.remoteCandidates}</p>
    <p>Unambiguous debt-account candidates (device / HYPRBOX): {report.reconciliation.accounts.localCandidates} / {report.reconciliation.accounts.remoteCandidates}</p>
    {report.reconciliation.unsupportedCurrency&&<p>Currency reconciliation required.</p>}
    {report.reconciliation.journalNeedsReview&&<p>Offline journal requires review.</p>}
    <p className="mt-1 text-muted-foreground">Possible duplicates are not confirmed matches. Candidates are preview only; no records are merged, uploaded or deleted.</p>
   </div>
   {(report.comparison.requiresReview||report.reconciliation.requiresResolution)&&<FinanceSourceReview key={report.revision} workspace={workspace} remote={report.remote} choices={choices} onChoices={setChoices}/>}
   <p className="mt-2 font-semibold">{(report.comparison.requiresReview||report.reconciliation.requiresResolution)?'Reconciliation required before enrollment. No automatic merge.':'Matching baseline. Review and explicitly enroll before sending.'}</p>
   {!workspace.financeSync&&!report.comparison.requiresReview&&!report.reconciliation.requiresResolution&&<button type="button" disabled={busy||actionBusy||autoEnabled} onClick={()=>void enroll()} className="mt-3 min-h-12 w-full rounded-xl border border-border px-3 text-[12px] font-semibold">Enroll matching baseline</button>}
  </div>}
 </details>;
}

function FinanceSourceReview({workspace,remote,choices,onChoices}:{workspace:SyncWorkspace;remote:FinanceSnapshot;choices:FinanceSourceChoice[];onChoices:(next:FinanceSourceChoice[])=>void}){
 try{
  const evidence=financeConflictEvidence(workspace,remote);
  const draft=previewFinanceSourceChoices(workspace,remote,choices);
  const groups=[...evidence.transactions.conflicts.map(x=>({...x,collection:'transactions' as const})),...evidence.accounts.conflicts.map(x=>({...x,collection:'accounts' as const}))];
  const duplicates=[...evidence.transactions.duplicates.map(group=>({collection:'transactions',group})),...evidence.accounts.duplicates.map(group=>({collection:'accounts',group}))];
  if(groups.length>100||duplicates.length>100||duplicates.some(x=>x.group.length>100))return <p role="status">Large history requires a separate reviewed reconciliation. Nothing has changed.</p>;
  const summarize=(value:Record<string,unknown>)=>Object.entries(value).map(([k,v])=>k+': '+String(v??'not set')).join('\n');
  return <details className="mt-2 rounded-lg border border-border p-2">
   <summary className="min-h-11 cursor-pointer font-semibold">Review conflicting records (draft only)</summary>
   <p>Choices stay in this comparison and do not save, upload or remove any records.</p>
   {groups.map(x=><fieldset key={x.collection+':'+x.id} className="mt-2 rounded border border-border p-2">
    <legend className="font-semibold">{x.collection} · {x.id}</legend>
    {(['device','authority'] as const).map(source=><label key={source} className="mt-1 block rounded border border-border p-2">
     <input type="radio" name={'reconcile:'+x.collection+':'+x.id} checked={choices.some(c=>c.collection===x.collection&&c.id===x.id&&c.source===source)} onChange={()=>onChoices([...choices.filter(c=>c.collection!==x.collection||c.id!==x.id),{collection:x.collection,id:x.id,source}])}/> {source==='device'?'Keep device version in draft':'Keep HYPRBOX version in draft'}
     <pre className="whitespace-pre-wrap break-all text-[11px]">{summarize(x[source])}</pre>
    </label>)}
   </fieldset>)}
   {duplicates.map(({collection,group},i)=><details key={collection+':'+i} className="mt-2 rounded border border-border p-2">
    <summary>Possible duplicate {collection} group {i+1}</summary>
    {group.map(x=><div key={x.id} className="mt-2 break-all">
     {x.device&&<pre className="whitespace-pre-wrap break-all">Device: {summarize(x.device)}</pre>}
     {x.authority&&<pre className="whitespace-pre-wrap break-all">HYPRBOX: {summarize(x.authority)}</pre>}
    </div>)}
   </details>)}
   <p className="mt-2">Selected conflicts: {draft.chosen}; unresolved: {draft.unresolved}. Remaining potential duplicate groups: {draft.remainingDuplicateTransactions+draft.remainingDuplicateAccounts}. Unresolved debt links: {draft.unresolvedDebtLinks}.</p>
   <p className="mt-1 font-semibold">Draft only. Applying choices and transferring the approved baseline are not enabled.</p>
  </details>;
 }catch{return <p role="status">Record comparison changed or could not be reviewed. Compare again. No changes saved.</p>;}
}
