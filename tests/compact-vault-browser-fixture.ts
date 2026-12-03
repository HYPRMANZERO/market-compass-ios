import {openIndexedCompactJournalBackend} from '../artifacts/market-compass/src/lib/compactVaultIndexedBackend.ts';
import {openCompactJournal} from '../artifacts/market-compass/src/lib/compactVaultJournal.ts';
const check=(condition:boolean,message:string)=>{if(!condition)throw Error(message);};
const password='synthetic-browser-test-only';
const blob=(s:string)=>new Blob([s]);
async function read(j:Awaited<ReturnType<typeof openCompactJournal>>,name:string){const parts:ArrayBuffer[]=[];for await(const b of j.blocks(name))parts.push(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength) as ArrayBuffer);return new Blob(parts).text();}
async function reject(p:Promise<unknown>){let failed=false;try{await p;}catch{failed=true;}check(failed,'Expected rejection');}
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
  return {passed:true,engine:navigator.userAgent,tests:['real transaction rollback','stale tab conflict','compaction','previous snapshot','close/reopen persistence']};
 }finally{a.close();b.close();await new Promise<void>((resolve,reject)=>{const d=indexedDB.deleteDatabase('market-compass-compactvault-prototype-'+namespace);d.onsuccess=()=>resolve();d.onerror=()=>reject(d.error);d.onblocked=()=>reject(Error('test DB cleanup blocked'));});}
}
