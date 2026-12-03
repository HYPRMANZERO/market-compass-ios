/** Non-destructive legacy migration rehearsal. The existing v1/v2 encrypted
 * vault remains authoritative; this module does not switch application storage,
 * delete backups, or export plaintext. A dedicated empty journal is required.
 */
import {decryptWorkspace,encryptWorkspace,validateRecord,type EncryptedRecord} from './localVault.ts';
import {browserDeviceHints,type DeviceHints} from './compactVaultResources.ts';
import {openCompactJournal,type JournalBackend} from './compactVaultJournal.ts';
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const META='workspace-fields';
const KEY=/^[A-Za-z_][A-Za-z0-9_]{0,79}$/;
const validKey=(key:string)=>KEY.test(key)&&!['__proto__','prototype','constructor'].includes(key);
const fail=():never=>{throw Error('Workspace cannot be safely migrated; retain the original encrypted backup.');};
function fields(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))return fail();
 const data=value as Record<string,unknown>,keys=Object.keys(data);
 if(keys.length>63||keys.some(key=>!validKey(key))||!Array.isArray(data.accounts)||!Array.isArray(data.drafts)||!Array.isArray(data.queue))return fail();
 return data;
}
type Journal=Awaited<ReturnType<typeof openCompactJournal>>;
function encode(value:unknown){const serialized=JSON.stringify(value);if(serialized===undefined)return fail();return new Blob([enc.encode(serialized)]);}
async function readJson(journal:Journal,name:string){
 // Per-field materialization is explicitly bounded by the journal's total
 // size limit. The future live application will page large collections.
 const parts:ArrayBuffer[]=[];for await(const bytes of journal.blocks(name))parts.push(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer);
 try{return JSON.parse(dec.decode(await new Blob(parts).arrayBuffer()));}catch{return fail();}
}
export async function restoreJournalWorkspace(journal:Journal):Promise<Record<string,unknown>>{
 const order=await readJson(journal,META);
 if(!Array.isArray(order)||order.length>63||order.some(x=>typeof x!=='string'||!validKey(x))||new Set(order).size!==order.length)return fail();
 const expected=new Set([META,...order.map(k=>'field.'+k)]);
 const actual=journal.list();if(actual.length!==expected.size||actual.some(r=>!expected.has(r.name)))return fail();
 const restored:Record<string,unknown>={};
 for(const key of order)Object.defineProperty(restored,key,{value:await readJson(journal,'field.'+key),enumerable:true,writable:true,configurable:true});
 return fields(restored);
}
export async function rehearseLegacyMigration(record:EncryptedRecord,password:string,destination:JournalBackend){
 validateRecord(record);
 const initial=await destination.state();if(initial.head||initial.previous)throw Error('Migration destination must be an empty isolated journal.');
 const data=fields(await decryptWorkspace<unknown>(record,password));
 const changes=new Map<string,Blob|null>([[META,encode(Object.keys(data))]]);
 for(const key of Object.keys(data))changes.set('field.'+key,encode(data[key]));
 const journal=await openCompactJournal(destination,password);
 try{
  // A competing initializer must never be overwritten by migration.
  if(journal.list().length|| (await destination.state()).head)throw Error('Migration destination changed.');
  await journal.update(changes);
  await journal.audit();
  const restored=await restoreJournalWorkspace(journal);
  if(JSON.stringify(restored)!==JSON.stringify(data))return fail();
  return {verified:true as const,fields:Object.keys(data).length,sourceVersion:record.version,sourcePreserved:true as const};
 }finally{journal.close();}
}

/** Adapter rehearsal: use only a migrated, isolated journal. The caller must
 * not treat this as authoritative until an explicit, durable migration switch
 * exists. Retains only field digests in addition to the caller's workspace.
 * Full JSON workspace compatibility is preserved; no new data schema required.
 */
async function fingerprint(serialized:string){
 const bytes=enc.encode(serialized);
 const hash=await crypto.subtle.digest('SHA-256',bytes.buffer as ArrayBuffer);
 return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
async function fieldDigests(data:Record<string,unknown>){
 const result=new Map<string,string>();
 for(const key of Object.keys(data)){
  const serialized=JSON.stringify(data[key]);if(serialized===undefined)return fail();
  result.set(key,await fingerprint(serialized));
 }
 return result;
}
export async function openJournalWorkspace(backend:JournalBackend,password:string,hints:DeviceHints=browserDeviceHints()){
 const journal=await openCompactJournal(backend,password,'current',hints);
 let closed=false,busy=false;
 const check=()=>{if(closed)throw Error('Workspace session is closed.');};
 try{
  if(!journal.list().length)throw Error('Workspace migration has not been verified.');
  const initial=await restoreJournalWorkspace(journal);
  let baseline=await fieldDigests(initial),order=Object.keys(initial);
  async function save(value:unknown){
   check();if(busy)throw Error('Workspace operation already running.');busy=true;
   try{
    const data=fields(value),nextOrder=Object.keys(data),nextDigests=new Map<string,string>();
    const changes=new Map<string,Blob|null>();
    // Serialize each field once. Do not serialize or copy the whole workspace.
    for(const key of nextOrder){
     check();const json=JSON.stringify(data[key]);if(json===undefined)return fail();
     const hash=await fingerprint(json);nextDigests.set(key,hash);
     if(hash!==baseline.get(key))changes.set('field.'+key,new Blob([json]));
    }
    for(const key of baseline.keys())if(!nextDigests.has(key))changes.set('field.'+key,null);
    if(JSON.stringify(nextOrder)!==JSON.stringify(order))changes.set(META,encode(nextOrder));
    // The journal permits at most 64 operations in one atomic commit.
    // Fail closed for a pathological wide-schema replacement rather than
    // publish only a subset of the user's data.
    if(changes.size>64)return fail();
    check();const result=await journal.update(changes);
    check();baseline=nextDigests;order=nextOrder;
    return {...result,changedFields:[...changes.keys()].filter(k=>k!==META).length};
   }finally{busy=false;}
  }
  async function exportLegacy(entered:string){
   check();if(busy)throw Error('Workspace operation already running.');busy=true;
   let verifier:Journal|undefined;
   try{
    // Verify the password against the committed journal independently. This
    // prevents producing a supposedly compatible backup under a mistyped key.
    verifier=await openCompactJournal(backend,entered,'current',{hidden:true});
    await verifier.audit();const data=await restoreJournalWorkspace(verifier);
    // Empty update also performs a stale-head check. Reject if another tab
    // saved since this session opened; do not silently export newer data.
    await journal.update(new Map());
    check();return await encryptWorkspace(data,entered);
   }finally{verifier?.close();busy=false;}
  }
  function close(){closed=true;baseline.clear();order=[];journal.close();}
  return {initial,save,exportLegacy,setResourceHints:journal.setResourceHints,resourceStats:journal.resourceStats,close};
 }catch(e){journal.close();throw e;}
}
