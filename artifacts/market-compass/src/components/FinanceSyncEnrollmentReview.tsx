import {useEffect,useRef,useState} from 'react';
import {currentAssistantEdition} from '@/lib/assistantEdition';
import {createFinanceSyncClient,ledgerEndpoint} from '@/lib/financeSyncClient';
import {enrollmentComparison,type SyncWorkspace} from '@/lib/financeSyncState';

type Comparison=ReturnType<typeof enrollmentComparison>;
export default function FinanceSyncEnrollmentReview({workspace}:{workspace:SyncWorkspace}){
 const [credential,setCredential]=useState('');
 const [busy,setBusy]=useState(false);
 const [report,setReport]=useState<{comparison:Comparison;revision:number}|null>(null);
 const [message,setMessage]=useState('');
 const requestId=useRef(0);
 const latest=useRef(workspace);latest.current=workspace;
 const edition=currentAssistantEdition();
 let supported=false;
 try{ledgerEndpoint(edition,window.location.origin);supported=true;}catch{/* Never send credentials from preview or unapproved origins. */}
 useEffect(()=>()=>{requestId.current++;},[]);
 useEffect(()=>{requestId.current++;setBusy(false);setReport(null);setMessage('');},[workspace.expenseEntries,workspace.accounts,workspace.financeOutbox,workspace.currency]);
 async function compare(){
  if(!supported||busy||!/^[A-Za-z0-9_-]{64,128}$/.test(credential))return;
  const snapshot=latest.current;
  const id=++requestId.current;
  const token=credential;
  // Credential is neither a banking password nor part of the workspace.
  // Clear the field immediately; use only this invocation's memory.
  setCredential('');setBusy(true);setReport(null);setMessage('');
  try{
   const client=createFinanceSyncClient({edition,pageOrigin:window.location.origin,credential:token});
   const status=await client.status();
   if(requestId.current!==id)return;
   const remote=await client.pull(status);
   if(requestId.current!==id)return;
   const current=latest.current;
   if(current.expenseEntries!==snapshot.expenseEntries||current.accounts!==snapshot.accounts||
     current.financeOutbox!==snapshot.financeOutbox||current.currency!==snapshot.currency){
    setMessage('Local records changed during comparison. Compare again.');return;
   }
   setReport({comparison:enrollmentComparison(snapshot,remote),revision:remote.revision});
   setMessage('Read-only comparison complete. No records uploaded or changed.');
  }catch{
   if(requestId.current===id)setMessage('Comparison unavailable. Check the approved private connection and ledger credential. Existing local records are unchanged.');
  }finally{if(requestId.current===id)setBusy(false);}
 }
 return <details className="rounded-xl border border-border bg-card p-3" aria-label="Private ledger enrollment review">
  <summary className="flex min-h-11 cursor-pointer items-center text-[12px] font-bold">Compare with HYPRBOX</summary>
  <p className="mt-2 text-[11px] leading-5 text-muted-foreground">Preview enrollment by comparing this device's approved transactions and debt accounts against the encrypted private ledger. This is read-only, not live synchronization. Different histories require review.</p>
  {!supported?<p role="note" className="mt-2 text-[11px] font-semibold">Comparison is available only from the approved installed editions.</p>:<>
   <label className="mt-3 block text-[12px] font-semibold">Dedicated ledger credential
    <input type="password" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} maxLength={128}
     value={credential} disabled={busy} onChange={e=>{setCredential(e.target.value);setReport(null);setMessage('');}} className="mt-1 block min-h-12 w-full rounded-xl border border-input bg-background px-3 text-[16px] font-normal"/>
   </label>
   <p className="mt-1 text-[11px] leading-5 text-muted-foreground">Use only the credential provisioned for this device. Never use a bank password or AI access key. It is not saved or sent to Compass AI.</p>
   <button type="button" disabled={busy||!/^[A-Za-z0-9_-]{64,128}$/.test(credential)} onClick={()=>void compare()} className="mt-3 min-h-12 w-full rounded-xl bg-primary px-3 text-[12px] font-semibold text-primary-foreground disabled:opacity-40">{busy?'Comparing private records…':'Compare records (read only)'}</button>
  </>}
  {message&&<p role="status" className="mt-2 text-[11px] leading-5">{message}</p>}
  {report&&<div className="mt-3 rounded-xl border border-border p-3 text-[11px]" aria-label="Enrollment comparison result">
   <p className="font-bold">HYPRBOX revision {report.revision}</p>
   <div className="mt-2 grid grid-cols-2 gap-2">
    {([['Transactions',report.comparison.ledger],['Debt accounts',report.comparison.accounts]] as const).map(([label,value])=><div key={label} className="rounded-lg bg-muted/40 p-2">
     <p className="font-semibold">{label}</p><p>Matched: {value.matched}</p><p>Only on device: {value.localOnly}</p><p>Only on HYPRBOX: {value.remoteOnly}</p><p>Conflicting IDs: {value.conflicts}</p>
    </div>)}
   </div>
   <p className="mt-2">Pending local batches: {report.comparison.pending}</p>
   <p className="mt-2 font-semibold">{report.comparison.requiresReview?'Reconciliation required before enrollment. No automatic merge.':'Matching baseline. Eligible for reviewed enrollment when live synchronization is enabled.'}</p>
  </div>}
 </details>;
}
