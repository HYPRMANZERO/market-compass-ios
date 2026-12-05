import {openIndexedCompactJournalBackend} from '../artifacts/market-compass/src/lib/compactVaultIndexedBackend.ts';
import {openCompactJournal} from '../artifacts/market-compass/src/lib/compactVaultJournal.ts';
import {encryptWorkspace,decryptWorkspace,readWorkspaceAuthority,writeVaultIfCurrent,writeVault,readJournalRollback,restoreWorkspaceAuthority} from '../artifacts/market-compass/src/lib/localVault.ts';
import {openWorkspaceSession,activateWorkspaceJournal,prepareAuthorityRecovery} from '../artifacts/market-compass/src/lib/workspaceSession.ts';
const check=(condition:boolean,message:string)=>{if(!condition)throw Error(message);};
const password='synthetic-browser-test-only';
const blob=(s:string)=>new Blob([s]);
async function read(j:Awaited<ReturnType<typeof openCompactJournal>>,name:string){const parts:ArrayBuffer[]=[];for await(const b of j.blocks(name))parts.push(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength) as ArrayBuffer);return new Blob(parts).text();}
async function reject(p:Promise<unknown>){let failed=false;try{await p;}catch{failed=true;}check(failed,'Expected rejection');}

async function simulatedOldClientWrite(record:Awaited<ReturnType<typeof encryptWorkspace>>){
 const db=await new Promise<IDBDatabase>((resolve,reject)=>{const req=indexedDB.open('market-compass-local-vault',1);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
 try{await new Promise<void>((resolve,reject)=>{
  const tx=db.transaction('records','readwrite');tx.objectStore('records').put(record,'workspace');
  tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);
 });}finally{db.close();}
}
async function runAuthorityTest(namespace:string){
 // This fixture is only served in the dedicated ephemeral Chromium CI
 // profile. Never manipulate a vault on a production origin.
 check(location.hostname==='127.0.0.1'&&namespace.startsWith('ci-'),'Authority fixture requires isolated CI origin');
 const existing=await indexedDB.databases();
 check(!existing.some(db=>db.name==='market-compass-local-vault'),'Existing database; refusing synthetic authority test');
 const data={accounts:[{id:'synthetic',amount:'10.00'}],drafts:[],queue:[],unknownField:{keep:true}};
 const original=await encryptWorkspace(data,password);
 let active:Awaited<ReturnType<typeof openWorkspaceSession>>|undefined;
 let other:Awaited<ReturnType<typeof openWorkspaceSession>>|undefined;
 let journalNamespace:string|undefined;
 try{
  await writeVaultIfCurrent(null,original);
  const stale=await encryptWorkspace({...data,unknownField:{keep:false}},password);
  await reject(writeVaultIfCurrent(stale,original));
  active=await activateWorkspaceJournal(original,password);
  const state=await readWorkspaceAuthority();
  check(state.kind==='journal','Journal authority not activated');
  if(state.kind!=='journal')throw Error('No pointer');
  journalNamespace=state.pointer.namespace;
  check((await readJournalRollback(state.pointer)).ciphertext===original.ciphertext,'Original encrypted rollback changed');
  await reject(writeVault(original));
  const changed={...data,accounts:[{id:'synthetic',amount:'20.00'}]};
  await active.save(changed);
  const prepared=await active.prepareBackup();
  check(JSON.stringify(await decryptWorkspace(prepared,password))===JSON.stringify(changed),'Journal backup changed fields');
  other=await openWorkspaceSession(password);
  check(JSON.stringify(other.initial)===JSON.stringify(changed),'Journal reopen mismatch');
  await active.save({...changed,unknownField:{keep:true,newValue:1}});
  await reject(other.save(changed));
  other.close();other=undefined;
  const oldClient=await encryptWorkspace({...data,accounts:[{id:'synthetic',amount:'99.00'}]},password);
  await simulatedOldClientWrite(oldClient);
  const conflict=await readWorkspaceAuthority();
  check(conflict.kind==='conflict','Older client conflict not detected');
  await reject(active.save(changed));await reject(openWorkspaceSession(password));
  const journalCopy=await prepareAuthorityRecovery(conflict,password,'journal');
  const legacyCopy=await prepareAuthorityRecovery(conflict,password,'conflicting-legacy');
  check(JSON.stringify(await decryptWorkspace(journalCopy,password))===JSON.stringify({...changed,unknownField:{keep:true,newValue:1}}),'Journal recovery mismatch');
  check(legacyCopy.ciphertext===oldClient.ciphertext,'Conflicting old copy lost');
  active.close();active=undefined;
  await restoreWorkspaceAuthority(conflict,journalCopy);
  const recovered=await openWorkspaceSession(password);
  try{check(recovered.kind==='legacy','Explicit restore did not restore legacy authority');check(JSON.stringify(recovered.initial)===JSON.stringify(await decryptWorkspace(journalCopy,password)),'Restore mismatch');}finally{recovered.close();}
  check((await readJournalRollback(state.pointer)).ciphertext===original.ciphertext,'Pre-migration recovery was removed');
 }finally{
  active?.close();other?.close();
  const names=['market-compass-local-vault',...(journalNamespace?['market-compass-compactvault-prototype-'+journalNamespace]:[])];
  for(const name of names)await new Promise<void>((resolve,reject)=>{const d=indexedDB.deleteDatabase(name);d.onsuccess=()=>resolve();d.onerror=()=>reject(d.error);d.onblocked=()=>reject(Error('test DB cleanup blocked'));});
 }
}

export async function runBrowserTest(namespace:string){
 const a=await openIndexedCompactJournalBackend(namespace),b=await openIndexedCompactJournalBackend(namespace);
 try{
  const j=await openCompactJournal(a,password);
  await j.update(new Map([['ledger',blob('generation-one')]]));
  const initial=await a.state();
  const competing=await openCompactJournal(b,password);
  // Trigger an actual IndexedDB constraint error AFTER a new block has been
  // queued. The entire transaction including head change must roll back.
  const firstId=crypto.randomUUID().replaceAll('-','');
  const block={id:firstId,nonce:new Uint8Array(12),cipher:new Uint8Array(17)};
  await reject(a.commit(initial.head!.id,{...initial.head!,id:crypto.randomUUID().replaceAll('-','')},[block,block]));
  check(!(await a.block(firstId)),'Aborted transaction leaked block');
  check((await a.state()).head?.id===initial.head!.id,'Aborted transaction changed head');
  await j.update(new Map([['ledger',blob('generation-two')]]));
  await reject(competing.update(new Map([['ledger',blob('stale-tab')]])));
  await j.update(new Map([['ledger',blob('generation-three')]]));
  const result=await j.compact();check(result.removed===1&&result.retained===2,'Compaction retained wrong generations');
  const prev=await openCompactJournal(b,password,'previous');check(await read(prev,'ledger')==='generation-two','Previous generation failed recovery');
  prev.close();j.close();competing.close();a.close();b.close();
  const reopened=await openIndexedCompactJournalBackend(namespace);
  try{const recovered=await openCompactJournal(reopened,password);await recovered.audit();check(await read(recovered,'ledger')==='generation-three','Reopen failed');recovered.close();}finally{reopened.close();}
  await runAuthorityTest(namespace);
  return {passed:true,engine:navigator.userAgent,tests:['real transaction rollback','stale tab conflict','compaction','previous snapshot','close/reopen persistence','atomic authority activation','legacy CAS','original rollback','older-client conflict recovery','explicit restore']};
 }finally{a.close();b.close();await new Promise<void>((resolve,reject)=>{const d=indexedDB.deleteDatabase('market-compass-compactvault-prototype-'+namespace);d.onsuccess=()=>resolve();d.onerror=()=>reject(d.error);d.onblocked=()=>reject(Error('test DB cleanup blocked'));});}
}
