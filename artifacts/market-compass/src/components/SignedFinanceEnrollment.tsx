import {useEffect,useRef,useState} from 'react';
import {currentAssistantEdition} from '@/lib/assistantEdition';
import {ledgerEndpoint} from '@/lib/financeSyncClient';
import {parseSignedEnrollmentInput,type SignedEnrollmentInput} from '@/lib/financeEnrollmentInput';

export default function SignedFinanceEnrollment({busy,password,onApply}:{busy:boolean;password:string;onApply:(input:SignedEnrollmentInput,password:string,active:()=>boolean)=>Promise<void>}){
 const [handoff,setHandoff]=useState(''),[spki,setSpki]=useState(''),[fingerprint,setFingerprint]=useState(''),[credential,setCredential]=useState('');
 const [approved,setApproved]=useState(false),[message,setMessage]=useState('');
 const mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 let supported=false;try{ledgerEndpoint(currentAssistantEdition(),window.location.origin);supported=true;}catch{}
 if(!supported)return null;
 async function apply(){
  if(busy||!approved||!password)return;
  setMessage('');
  try{
   const input=parseSignedEnrollmentInput(handoff,spki,fingerprint,credential);
   setCredential('');setHandoff('');setApproved(false);
   await onApply(input,password,()=>mounted.current&&document.visibilityState==='visible');
   if(mounted.current)setMessage('Enrollment saved with encrypted recovery. Unlock to inspect the new revision.');
  }catch{setCredential('');setApproved(false);if(mounted.current)setMessage('Enrollment not confirmed. Keep the original encrypted backup and request fresh review.');}
 }
 const field='mt-1 block min-h-12 w-full rounded-xl border border-input bg-background px-3 text-[16px]';
 return <details className="mt-4 rounded-xl border border-border px-3 py-3 text-[12px]" aria-label="Signed pending-journal enrollment">
  <summary className="min-h-11 cursor-pointer font-semibold">Enroll reviewed pending changes</summary>
  <p className="mt-2 leading-5 text-muted-foreground">For an existing locked vault only. Export the exact saved vault before locking, retain that export, and have the owner-local HYPRBOX reviewer approve it. Use the separately verified signing public key and fingerprint, not a key supplied inside an untrusted handoff. Do not unlock or restore the vault between export and enrollment. The existing financial history must match the approved authority baseline.</p>
  <label className="mt-3 block">Signed handoff JSON<textarea className={field} rows={3} maxLength={8192} value={handoff} disabled={busy} onChange={e=>{setHandoff(e.target.value);setApproved(false)}}/></label>
  <label className="mt-3 block">Trusted public key (SPKI base64)<textarea className={field} rows={2} maxLength={400} value={spki} disabled={busy} onChange={e=>{setSpki(e.target.value);setApproved(false)}}/></label>
  <label className="mt-3 block">Independently verified SHA-256 fingerprint<input className={field} maxLength={64} autoComplete="off" autoCapitalize="none" spellCheck={false} value={fingerprint} disabled={busy} onChange={e=>{setFingerprint(e.target.value);setApproved(false)}}/></label>
  <label className="mt-3 block">Dedicated ledger credential<input className={field} type="password" maxLength={128} autoComplete="off" autoCapitalize="none" spellCheck={false} value={credential} disabled={busy} onChange={e=>{setCredential(e.target.value);setApproved(false)}}/></label>
  <p className="mt-2 text-muted-foreground">Enter this vault's password above. Credentials are not persisted.</p>
  <label className="mt-3 flex gap-2"><input type="checkbox" checked={approved} disabled={busy} onChange={e=>setApproved(e.target.checked)}/>I verified the signing fingerprint independently, retained the exact encrypted backup and approve retirement of the reviewed pending journal only.</label>
  <button type="button" disabled={busy||!approved||!password||!handoff||!spki||!fingerprint||!credential} onClick={()=>void apply()} className="mt-3 min-h-12 w-full rounded-xl border border-border px-3 font-semibold disabled:opacity-40">Apply signed enrollment</button>
  {message&&<p role="status" className="mt-2">{message}</p>}
 </details>;
}
