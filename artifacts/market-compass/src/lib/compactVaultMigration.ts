/** Non-destructive legacy migration rehearsal. The existing v1/v2 encrypted
 * vault remains authoritative; this module does not switch application storage,
 * delete backups, or export plaintext. A dedicated empty journal is required.
 */
import {decryptWorkspace,validateRecord,type EncryptedRecord} from './localVault.ts';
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
