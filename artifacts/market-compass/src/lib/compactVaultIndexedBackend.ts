/** Dedicated prototype IndexedDB namespace; never opens the production vault.
 * A single transaction commits new immutable blocks, head and predecessor.
 * Compaction is explicit and compares both generations in the same transaction.
 */
import type {JournalBackend,JournalHead,JournalBlock,JournalState} from './compactVaultJournal.ts';
const META='heads',BLOCKS='blocks',STATE='state';
const empty=():JournalState=>({head:null,previous:null});
const closedError=()=>Error('CompactVault database is closed.');
export async function openIndexedCompactJournalBackend(namespace:string):Promise<JournalBackend&{close:()=>void}>{
 if(typeof namespace!=='string'||! /^[A-Za-z0-9_-]{1,64}$/.test(namespace))throw Error('Invalid prototype namespace.');
 const db=await new Promise<IDBDatabase>((resolve,reject)=>{
  let settled=false;
  const request=indexedDB.open('market-compass-compactvault-prototype-'+namespace,1);
  request.onupgradeneeded=()=>{request.result.createObjectStore(META);request.result.createObjectStore(BLOCKS);};
  request.onsuccess=()=>{if(settled)request.result.close();else{settled=true;resolve(request.result);}};
  request.onerror=()=>{settled=true;reject(request.error??Error('Cannot open prototype vault.'));};
  request.onblocked=()=>{settled=true;reject(Error('Prototype database upgrade is blocked. Close other tabs.'));};
 });
 let closed=false;
 function close(){closed=true;db.close();}
 db.onversionchange=close;
 function txFor(mode:IDBTransactionMode,stores:string[]){
  if(closed)throw closedError();
  if(mode==='readwrite'){try{return db.transaction(stores,mode,{durability:'strict'});}catch{/* Older implementations: standard atomic IndexedDB transaction. */}}
  return db.transaction(stores,mode);
 }
 function transact<T>(mode:IDBTransactionMode,stores:string[],run:(tx:IDBTransaction,set:(result:T)=>void)=>void):Promise<T>{
  return new Promise((resolve,reject)=>{
   const tx=txFor(mode,stores);let value:T,ready=false,failure:unknown;
   tx.oncomplete=()=>ready?resolve(value):reject(Error('Prototype transaction completed without result.'));
   tx.onabort=()=>reject(failure??tx.error??Error('Prototype transaction aborted.'));
   const set=(result:T)=>{value=result;ready=true;};
   try{run(tx,set);}catch(e){failure=e;try{tx.abort();}catch{reject(e);}}
  });
 }
 function loadState(tx:IDBTransaction,fn:(state:JournalState)=>void){
  const request=tx.objectStore(META).get(STATE);
  request.onsuccess=()=>{try{fn((request.result as JournalState|undefined)??empty());}catch{tx.abort();}};
 }
 async function state(){return transact<JournalState>('readonly',[META],(tx,set)=>loadState(tx,set));}
 async function block(id:string){return transact<JournalBlock|undefined>('readonly',[BLOCKS],(tx,set)=>{const req=tx.objectStore(BLOCKS).get(id);req.onsuccess=()=>set(req.result as JournalBlock|undefined);});}
 async function commit(expected:string|null,next:JournalHead,blocks:JournalBlock[]){
  return transact<boolean>('readwrite',[META,BLOCKS],(tx,set)=>loadState(tx,current=>{
   if((current.head?.id??null)!==expected){set(false);return;}
   const store=tx.objectStore(BLOCKS);
   for(const b of blocks)store.add(b,b.id); // duplicate IDs abort; never overwrite immutable data
   tx.objectStore(META).put({head:next,previous:current.head} satisfies JournalState,STATE);
   set(true);
  }));
 }
 async function compact(expected:string,previous:string|null,keep:ReadonlySet<string>){
  return transact<number|null>('readwrite',[META,BLOCKS],(tx,set)=>loadState(tx,current=>{
   if(current.head?.id!==expected||(current.previous?.id??null)!==previous){set(null);return;}
   const store=tx.objectStore(BLOCKS),request=store.openKeyCursor();let removed=0;
   request.onsuccess=()=>{
    try{
     const cursor=request.result;
     if(!cursor){set(removed);return;}
     if(typeof cursor.primaryKey!=='string'||! /^[0-9a-f]{32}$/.test(cursor.primaryKey)){tx.abort();return;}
     if(!keep.has(cursor.primaryKey)){store.delete(cursor.primaryKey);removed++;}
     cursor.continue();
    }catch{tx.abort();}
   };
  }));
 }
 return {state,block,commit,compact,close};
}
