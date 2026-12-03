import {useRef,useState} from 'react';
import {openIndexedCompactJournalBackend} from '@/lib/compactVaultIndexedBackend';
import {rehearseLegacyMigration,openJournalWorkspace} from '@/lib/compactVaultMigration';
import {decryptWorkspace,readVault,shareVaultToFiles,type EncryptedRecord} from '@/lib/localVault';
/** Explicit migration-copy rehearsal. The legacy vault remains the authoritative
 * workspace until a separate, tested cutover transaction is implemented.
 * No password leaves the device; no raw records are persisted outside encryption.
 */
export default function CompactVaultMigrationControl({password,saving}:{password:string; saving:boolean}){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const running=useRef(false);
 const [recoveryRecord,setRecoveryRecord]=useState<EncryptedRecord|null>(null);
 const [copyAvailable,setCopyAvailable]=useState(()=>{try{return !!localStorage.getItem('mc-compactvault-last-verified-copy');}catch{return false;}});
 async function migrate(){
  if(running.current||saving)return;
  if(!window.confirm('Create a verified CompactVault encrypted migration copy of the last saved workspace? The original vault stays active and is not deleted. Export your current encrypted backup first.'))return;
  running.current=true;setBusy(true);setMessage('');setError('');setRecoveryRecord(null);
  let backend:Awaited<ReturnType<typeof openIndexedCompactJournalBackend>>|undefined;
  let session:Awaited<ReturnType<typeof openJournalWorkspace>>|undefined;
  try{
   const source=await readVault();
   if(!source)throw Error('Save the encrypted workspace first.');
   // Unique destination; a failed or interrupted migration cannot overwrite
   // a previously verified copy or the original vault.
   const namespace='migration-'+crypto.randomUUID();
   backend=await openIndexedCompactJournalBackend(namespace);
   const report=await rehearseLegacyMigration(source,password,backend);
   session=await openJournalWorkspace(backend,password,{hidden:true});
   const legacy=await decryptWorkspace<Record<string,unknown>>(source,password);
   if(JSON.stringify(session.initial)!==JSON.stringify(legacy))throw Error('Restoration comparison failed.');
   const latest=await readVault();
   if(!latest||latest.ciphertext!==source.ciphertext||latest.iv!==source.iv||latest.salt!==source.salt){
    throw Error('The source changed during migration. Wait for save to finish and retry.');
   }
   // This stores only a randomly generated database identifier and source
   // timestamp; no plaintext data, passphrase, or encryption key.
   localStorage.setItem('mc-compactvault-last-verified-copy',JSON.stringify({namespace,sourceUpdatedAt:source.updatedAt,verifiedAt:new Date().toISOString()}));
   setCopyAvailable(true);
   setMessage('Verified '+report.fields+' workspace fields in the encrypted migration copy. Original vault remains active; this is a recovery candidate, not an automatic cutover.');
  }catch(e){setError('Migration copy not promoted. Your original encrypted vault remains unchanged. '+(e instanceof Error?e.message:'Verification failed.'));}
  finally{session?.close();backend?.close();running.current=false;setBusy(false);}
 }
 async function prepareRecovery(){
  if(running.current||saving)return;
  running.current=true;setBusy(true);setError('');setMessage('');setRecoveryRecord(null);
  let backend:Awaited<ReturnType<typeof openIndexedCompactJournalBackend>>|undefined;
  let session:Awaited<ReturnType<typeof openJournalWorkspace>>|undefined;
  try{
   const raw=localStorage.getItem('mc-compactvault-last-verified-copy');
   if(!raw)throw Error('No verified migration copy is recorded.');
   const meta=JSON.parse(raw);
   if(typeof meta.namespace!=='string'||!/^migration-[0-9a-f-]{36}$/.test(meta.namespace))throw Error('Invalid migration copy identifier.');
   backend=await openIndexedCompactJournalBackend(meta.namespace);
   session=await openJournalWorkspace(backend,password,{hidden:true});
   const record=await session.exportLegacy(password);
   setRecoveryRecord(record);
   setMessage('Verified recovery export prepared from the saved migration copy. It may be older than your current workspace. Tap Export recovery copy to save it separately.');
  }catch(e){setError(e instanceof Error?e.message:'Could not verify the recovery copy.');}
  finally{session?.close();backend?.close();running.current=false;setBusy(false);}
 }
 async function shareRecovery(){
  if(!recoveryRecord)return;
  try{const result=await shareVaultToFiles(recoveryRecord);setMessage(result==='cancelled'?'Recovery export cancelled.':'Recovery copy shared or downloaded. Verify the file exists before relying on it.');}
  catch{setError('Recovery export failed; encrypted copy remains on this device.');}
 }
 return <section className="rounded-xl border border-border bg-muted/30 p-3 text-[12px]" aria-label="CompactVault migration">
  <h3 className="font-bold">CompactVault migration preview</h3>
  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">Create an independently verified encrypted copy on this device. Existing storage, backups and normal saving remain unchanged. Extra storage is required for the copy.</p>
  <button type="button" disabled={busy||saving} onClick={()=>void migrate()} className="mt-2 min-h-11 rounded-xl border border-border px-3 font-semibold disabled:opacity-40">{busy?'Verifying encrypted copy…':'Create verified migration copy'}</button>
  {copyAvailable&&<button type="button" disabled={busy||saving} onClick={()=>void prepareRecovery()} className="mt-2 ml-2 min-h-11 rounded-xl border border-border px-3 font-semibold disabled:opacity-40">Prepare recovery export</button>}
  {recoveryRecord&&<button type="button" onClick={()=>void shareRecovery()} className="mt-2 ml-2 min-h-11 rounded-xl border border-border px-3 font-semibold">Export recovery copy</button>}
  {message&&<p role="status" className="mt-2">{message}</p>}
  {error&&<p role="alert" className="mt-2 text-destructive">{error}</p>}
 </section>;
}
