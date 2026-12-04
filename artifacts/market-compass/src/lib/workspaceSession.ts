/** Journal-aware workspace session. Old records and prior journal databases
 * are retained. The caller serializes operations and must never auto-resolve
 * conflicting legacy and journal authorities.
 */
import {activateJournalAuthority,assertJournalAuthority,decryptWorkspace,encryptWorkspace,readWorkspaceAuthority,readJournalRollback,writeVaultIfCurrent,type EncryptedRecord,type JournalAuthority,type WorkspaceAuthority} from './localVault.ts';
import {openIndexedCompactJournalBackend} from './compactVaultIndexedBackend.ts';
import {openJournalWorkspace,rehearseLegacyMigration} from './compactVaultMigration.ts';
import {browserDeviceHints} from './compactVaultResources.ts';
import {encodeWorkspaceMoney,decodeWorkspaceMoney} from './exactLedgerStorage.ts';
type Backend=Awaited<ReturnType<typeof openIndexedCompactJournalBackend>>;
type Journal=Awaited<ReturnType<typeof openJournalWorkspace>>;
export type WorkspaceSession={
 kind:'legacy'|'journal';
 initial:Record<string,unknown>;
 savedAt:string;
 legacyRecord:()=>EncryptedRecord|null;
 save:(value:unknown)=>Promise<{savedAt:string;record:EncryptedRecord|null}>;
 prepareBackup:()=>Promise<EncryptedRecord>;
 close:()=>void;
};
function workspace(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Vault contains an invalid workspace.');
 const v=value as Record<string,unknown>;
 if(!Array.isArray(v.accounts)||!Array.isArray(v.drafts)||!Array.isArray(v.queue))throw Error('Vault contains an invalid workspace.');
 return decodeWorkspaceMoney(v);
}
function legacySession(record:EncryptedRecord,initial:Record<string,unknown>,password:string):WorkspaceSession{
 let current=record,closed=false,busy=false,pass=password;
 const check=()=>{if(closed)throw Error('Workspace session closed.');};
 async function save(value:unknown){
  check();if(busy)throw Error('Workspace operation busy.');busy=true;
  try{const next=await encryptWorkspace(encodeWorkspaceMoney(workspace(value)),pass);check();await writeVaultIfCurrent(current,next);current=next;return {savedAt:next.updatedAt,record:next};}
  finally{busy=false;}
 }
 async function prepareBackup(){
  check();if(busy)throw Error('Workspace operation busy.');
  // Do not publish an older copy as the current backup after another tab saved.
  const state=await readWorkspaceAuthority();check();
  if(state.kind!=='legacy'||!state.record||state.record.ciphertext!==current.ciphertext||state.record.iv!==current.iv||state.record.salt!==current.salt||state.record.updatedAt!==current.updatedAt)throw Error('Workspace changed in another session; reopen before export.');
  return current;
 }
 return {kind:'legacy',initial,savedAt:record.updatedAt,legacyRecord:()=>current,save,prepareBackup,close(){closed=true;pass='';}};
}
function journalSession(pointer:JournalAuthority,backend:Backend,journal:Journal,password:string):WorkspaceSession{
 let closed=false,busy=false,pass=password;
 const check=()=>{if(closed)throw Error('Workspace session closed.');};
 const onVisibility=()=>{if(!closed)journal.setResourceHints(browserDeviceHints());};
 if(typeof document!=='undefined')document.addEventListener('visibilitychange',onVisibility);
 async function save(value:unknown){
  check();if(busy)throw Error('Workspace operation busy.');busy=true;
  try{
   await assertJournalAuthority(pointer);check();
   await journal.save(encodeWorkspaceMoney(workspace(value)));
   // A legacy client could race a cross-database commit; preserve the journal
   // and the conflicting legacy record, never silently pick one.
   await assertJournalAuthority(pointer);check();
   return {savedAt:new Date().toISOString(),record:null};
  }finally{busy=false;}
 }
 async function prepareBackup(){
  check();if(busy)throw Error('Workspace operation busy.');busy=true;
  try{
   await assertJournalAuthority(pointer);check();
   const record=await journal.exportLegacy(pass);
   await assertJournalAuthority(pointer);check();return record;
  }finally{busy=false;}
 }
 return {kind:'journal',initial:workspace(journal.initial),savedAt:pointer.activatedAt,legacyRecord:()=>null,save,prepareBackup,close(){
  if(closed)return;closed=true;pass='';
  if(typeof document!=='undefined')document.removeEventListener('visibilitychange',onVisibility);
  journal.close();backend.close();
 }};
}
export async function openWorkspaceSession(password:string):Promise<WorkspaceSession>{
 const state=await readWorkspaceAuthority();
 if(state.kind==='conflict')throw Error('A legacy client changed the vault after CompactVault activation. Both versions are retained. Export recovery copies before restoring a chosen version.');
 if(state.kind==='legacy'){
  if(!state.record)throw Error('There is no encrypted vault yet.');
  return legacySession(state.record,workspace(await decryptWorkspace<unknown>(state.record,password)),password);
 }
 const backend=await openIndexedCompactJournalBackend(state.pointer.namespace);
 let journal:Journal|undefined;
 try{
  journal=await openJournalWorkspace(backend,password);
  await assertJournalAuthority(state.pointer);
  return journalSession(state.pointer,backend,journal,password);
 }catch(e){journal?.close();backend.close();throw e;}
}
export async function activateWorkspaceJournal(expected:EncryptedRecord,password:string):Promise<WorkspaceSession>{
 const namespace='migration-'+crypto.randomUUID();
 const backend=await openIndexedCompactJournalBackend(namespace);
 let journal:Journal|undefined;
 try{
  await rehearseLegacyMigration(expected,password,backend);
  journal=await openJournalWorkspace(backend,password);
  const pointer:JournalAuthority={version:1,kind:'compactvault-journal',namespace,nonce:Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join(''),activatedAt:new Date().toISOString()};
  await activateJournalAuthority(expected,pointer);
  return journalSession(pointer,backend,journal,password);
 }catch(e){journal?.close();backend.close();throw e;}
}
/** Explicit recovery export bypasses authority conflict only to READ the
 * selected preserved version. It never promotes, writes or deletes it.
 */
export async function prepareAuthorityRecovery(state:WorkspaceAuthority,password:string,which:'journal'|'conflicting-legacy'|'original-legacy'):Promise<EncryptedRecord>{
 if(state.kind==='legacy')throw Error('No journal recovery is available.');
 if(which==='original-legacy'){
  const record=await readJournalRollback(state.pointer);
  workspace(await decryptWorkspace<unknown>(record,password));return record;
 }
 if(which==='conflicting-legacy'){
  if(state.kind!=='conflict'||!state.legacy)throw Error('No conflicting encrypted legacy copy.');
  workspace(await decryptWorkspace<unknown>(state.legacy,password));return state.legacy;
 }
 const backend=await openIndexedCompactJournalBackend(state.pointer.namespace);
 let journal:Journal|undefined;
 try{journal=await openJournalWorkspace(backend,password,{hidden:true});return await journal.exportLegacy(password);}
 finally{journal?.close();backend.close();}
}
