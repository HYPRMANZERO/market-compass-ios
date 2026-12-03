/** Experimental copy-on-write encrypted record journal, independent of the live
 * workspace. Backend must atomically compare the head, add immutable blocks and
 * publish a new head retaining its predecessor. No OS disk changes.
 */
import {BLOCK_BYTES,MAX_ARCHIVE_BYTES} from './compactVaultBlocks.ts';
import {browserDeviceHints,chooseResourceBudget,createBlockCache,cooperativeWork,type DeviceHints} from './compactVaultResources.ts';
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const MAX_RECORDS=256,MAX_BLOCKS=512,MAX_MANIFEST=512*1024,MAX_CHANGES=64;
const ID=/^[0-9a-f]{32}$/,HASH=/^[0-9a-f]{64}$/;
const fail=():never=>{throw Error('Invalid CompactVault journal data.');};
const ab=(x:Uint8Array)=>x.buffer.slice(x.byteOffset,x.byteOffset+x.byteLength) as ArrayBuffer;
const hex=(x:Uint8Array)=>Array.from(x,b=>b.toString(16).padStart(2,'0')).join('');
const random=(n:number)=>crypto.getRandomValues(new Uint8Array(n));
const id=()=>hex(random(16));
const int=(x:unknown,min:number,max:number):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const nameOK=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_.-]{1,96}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
const keys=(x:object)=>Object.keys(x).sort().join(',');
type Codec='raw'|'gzip';
type Ref={id:string;hash:string;length:number;codec:Codec};
type Entry={name:string;length:number;blocks:Ref[]};
type Manifest={version:1;records:Entry[]};
export type JournalHead={version:1;id:string;salt:Uint8Array;nonce:Uint8Array;cipher:Uint8Array};
export type JournalBlock={id:string;nonce:Uint8Array;cipher:Uint8Array};
export type JournalState={head:JournalHead|null;previous:JournalHead|null};
export interface JournalBackend{
 state():Promise<JournalState>;
 block(id:string):Promise<JournalBlock|undefined>;
 commit(expected:string|null,next:JournalHead,blocks:JournalBlock[]):Promise<boolean>;
 compact(expected:string,previous:string|null,keep:ReadonlySet<string>):Promise<number|null>;
}
async function derive(password:string,salt:Uint8Array){
 if(!password)throw Error('Vault password required.');
 const material=await crypto.subtle.importKey('raw',ab(enc.encode(password)),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:ab(salt),iterations:310000},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
const aad=(domain:string,salt:Uint8Array,identity:string,extra='')=>enc.encode('CVJ1|'+domain+'|'+hex(salt)+'|'+identity+'|'+extra);
async function encrypt(key:CryptoKey,nonce:Uint8Array,context:Uint8Array,data:Uint8Array){
 return new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:ab(nonce),additionalData:ab(context)},key,ab(data)));
}
async function decrypt(key:CryptoKey,nonce:Uint8Array,context:Uint8Array,data:Uint8Array){
 try{return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:ab(nonce),additionalData:ab(context)},key,ab(data)));}catch{return fail();}
}
async function digest(data:Uint8Array){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',ab(data))));}
async function pack(raw:Uint8Array):Promise<{codec:Codec;bytes:Uint8Array}>{
 if(raw.length>=64&&typeof CompressionStream!=='undefined'&&typeof DecompressionStream!=='undefined'){
  const zipped=new Uint8Array(await new Response(new Blob([ab(raw)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  if(zipped.length<raw.length)return {codec:'gzip',bytes:zipped};
 }
 return {codec:'raw',bytes:raw};
}
async function unpack(packed:Uint8Array,ref:Ref){
 if(ref.codec==='raw'){if(packed.length!==ref.length)return fail();return packed;}
 if(typeof DecompressionStream==='undefined'||packed.length>=ref.length)return fail();
 const reader=new Blob([ab(packed)]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
 const result=new Uint8Array(ref.length);let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;if(value.length>result.length-n)return fail();result.set(value,n);n+=value.length;}if(n!==result.length)return fail();return result;}
 finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
}
function validateHead(h:JournalHead){
 if(!h||keys(h)!=='cipher,id,nonce,salt,version'||h.version!==1||!ID.test(h.id)||!(h.salt instanceof Uint8Array)||h.salt.length!==16||!(h.nonce instanceof Uint8Array)||h.nonce.length!==12||!(h.cipher instanceof Uint8Array)||!int(h.cipher.length,17,MAX_MANIFEST+16))return fail();
}
function validateManifest(m:Manifest){
 if(!m||typeof m!=='object'||keys(m)!=='records,version'||m.version!==1||!Array.isArray(m.records)||m.records.length>MAX_RECORDS)return fail();
 const names=new Set<string>(),refs=new Map<string,string>();let total=0,blocks=0;
 for(const r of m.records){
  if(!r||keys(r)!=='blocks,length,name'||!nameOK(r.name)||names.has(r.name)||!int(r.length,0,MAX_ARCHIVE_BYTES)||!Array.isArray(r.blocks)||r.blocks.length!==Math.ceil(r.length/BLOCK_BYTES))return fail();
  names.add(r.name);total+=r.length;blocks+=r.blocks.length;
  if(total>MAX_ARCHIVE_BYTES||blocks>MAX_BLOCKS)return fail();
  for(let i=0;i<r.blocks.length;i++){
   const b=r.blocks[i];
   if(!b||keys(b)!=='codec,hash,id,length'||!ID.test(b.id)||!HASH.test(b.hash)||b.length!==Math.min(BLOCK_BYTES,r.length-i*BLOCK_BYTES)||!['raw','gzip'].includes(b.codec))return fail();
   const identity=JSON.stringify(b),old=refs.get(b.id);
   if(old!==undefined&&old!==identity)return fail();refs.set(b.id,identity);
  }
 }
 return m;
}
async function readManifest(head:JournalHead,key:CryptoKey,salt:Uint8Array):Promise<Manifest>{
 validateHead(head);if(hex(head.salt)!==hex(salt))return fail();
 const bytes=await decrypt(key,head.nonce,aad('manifest',salt,head.id),head.cipher);
 try{return validateManifest(JSON.parse(dec.decode(bytes)));}catch{return fail();}
}
async function makeHead(manifest:Manifest,key:CryptoKey,salt:Uint8Array):Promise<JournalHead>{
 validateManifest(manifest);const bytes=enc.encode(JSON.stringify(manifest));if(bytes.length>MAX_MANIFEST)return fail();
 const identity=id(),nonce=random(12);
 return {version:1,id:identity,salt:salt.slice(),nonce,cipher:await encrypt(key,nonce,aad('manifest',salt,identity),bytes)};
}
export async function openCompactJournal(backend:JournalBackend,password:string,snapshot:'current'|'previous'='current',hints:DeviceHints=browserDeviceHints()){
 if(snapshot!=='current'&&snapshot!=='previous')return fail();
 let current=await backend.state();if(!current.head&&current.previous)return fail();
 const selected=snapshot==='previous'?current.previous:current.head;
 if(snapshot==='previous'&&!selected)throw Error('No previous snapshot is available.');
 if(selected)validateHead(selected);
 const salt=selected?.salt.slice()??random(16),key=await derive(password,salt);
 let manifest:Manifest=selected?await readManifest(selected,key,salt):{version:1,records:[]};
 let busy=false,closed=false;
 let budget=chooseResourceBudget(hints);const blockCache=createBlockCache(budget.cacheBytes);
 function setResourceHints(next:DeviceHints){check();budget=chooseResourceBudget(next);blockCache.resize(budget.cacheBytes);return {...budget};}
 const check=()=>{if(closed)throw Error('Journal session is closed.');};
 async function readBlock(ref:Ref,fresh=true){
  check();if(!fresh){const cached=blockCache.get(ref.id);if(cached)return cached;}
  const b=await backend.block(ref.id);
  if(!b||b.id!==ref.id||!(b.nonce instanceof Uint8Array)||b.nonce.length!==12||!(b.cipher instanceof Uint8Array)||!int(b.cipher.length,17,ref.length+16))return fail();
  const raw=await unpack(await decrypt(key,b.nonce,aad('block',salt,ref.id,ref.codec+'|'+ref.length),b.cipher),ref);
  if(await digest(raw)!==ref.hash)return fail();check();if(!fresh)blockCache.put(ref.id,raw);return raw;
 }
 async function audit(m:Manifest){const checkpoint=cooperativeWork(budget);for(const r of m.records)for(const b of r.blocks){await checkpoint();await readBlock(b,true);}}
 async function* blocks(name:string){check();const r=manifest.records.find(x=>x.name===name);if(!r)throw Error('Journal record not found.');const checkpoint=cooperativeWork(budget);for(const b of r.blocks){check();await checkpoint();yield await readBlock(b,false);}}
 async function update(changes:ReadonlyMap<string,Blob|null>){
  check();if(snapshot==='previous')throw Error('Previous snapshot is read-only.');if(busy)throw Error('Journal update already running.');busy=true;
  try{
   const checkpoint=cooperativeWork(budget);
   if(!(changes instanceof Map)||changes.size>MAX_CHANGES)return fail();
   const next=new Map(manifest.records.map(r=>[r.name,r]));
   let total=manifest.records.reduce((n,r)=>n+r.length,0);
   for(const [name,source] of changes){
    if(!nameOK(name)||source!==null&&(!(source instanceof Blob)||!int(source.size,0,MAX_ARCHIVE_BYTES)))return fail();
    total-=next.get(name)?.length??0;total+=source?.size??0;
    if(source===null)next.delete(name);else next.set(name,{name,length:source.size,blocks:[]});
   }
   if(total>MAX_ARCHIVE_BYTES||next.size>MAX_RECORDS||Array.from(next.values()).reduce((n,r)=>n+Math.ceil(r.length/BLOCK_BYTES),0)>MAX_BLOCKS)return fail();
   const cache=new Map<string,Ref>();
   for(const r of manifest.records)for(const b of r.blocks)cache.set(b.hash+'|'+b.length,b);
   const pending:JournalBlock[]=[];const verified=new Set<string>();let reused=0;
   for(const [name,source] of changes){
    if(source===null)continue;const refs:Ref[]=[];
    for(let i=0;i<source.size;i+=BLOCK_BYTES){
     check();await checkpoint();const raw=new Uint8Array(await source.slice(i,i+BLOCK_BYTES).arrayBuffer()),hash=await digest(raw),identity=hash+'|'+raw.length;
     const old=cache.get(identity);
     if(old){if(!verified.has(old.id)){await readBlock(old);verified.add(old.id);}refs.push(old);reused++;continue;}
     const packed=await pack(raw),ref:Ref={id:id(),hash,length:raw.length,codec:packed.codec},nonce=random(12);
     const cipher=await encrypt(key,nonce,aad('block',salt,ref.id,ref.codec+'|'+ref.length),packed.bytes);
     pending.push({id:ref.id,nonce,cipher});refs.push(ref);cache.set(identity,ref);verified.add(ref.id);
    }
    next.set(name,{name,length:source.size,blocks:refs});
   }
   const proposal=validateManifest({version:1,records:[...next.values()].sort((a,b)=>a.name.localeCompare(b.name))});
   if(JSON.stringify(proposal)===JSON.stringify(manifest)&&current.head){
    const state=await backend.state();
    if(state.head?.id!==current.head.id)throw Error('Journal changed in another session. Reopen before saving.');
    return {changed:false,newBlocks:0,reusedBlocks:reused,head:current.head.id};
   }
   const head=await makeHead(proposal,key,salt);check();
   if(!await backend.commit(current.head?.id??null,head,pending))throw Error('Journal changed in another session. Reopen before saving.');
   current={head,previous:current.head};manifest=proposal;blockCache.clear();
   return {changed:true,newBlocks:pending.length,reusedBlocks:reused,head:head.id};
  }finally{busy=false;}
 }
 async function compact(){
  check();if(snapshot==='previous')throw Error('Previous snapshot is read-only.');if(busy||!current.head)throw Error('Journal is busy or has no committed snapshot.');busy=true;
  try{
   const state=await backend.state();
   if(state.head?.id!==current.head.id||state.previous?.id!==current.previous?.id)throw Error('Journal changed. Reopen before compaction.');
   const previous=state.previous?await readManifest(state.previous,key,salt):null;
   await audit(manifest);if(previous)await audit(previous);
   const keep=new Set([...manifest.records,...(previous?.records??[])].flatMap(r=>r.blocks.map(b=>b.id)));
   check();const removed=await backend.compact(current.head.id,current.previous?.id??null,keep);
   if(removed===null)throw Error('Journal changed. Compaction cancelled.');
   blockCache.clear();return {removed,retained:keep.size};
  }finally{busy=false;}
 }
 return {readOnly:snapshot==='previous',setResourceHints,resourceStats:()=>{check();return {budget:{...budget},cache:blockCache.stats()};},list:()=>{check();return manifest.records.map(({name,length})=>({name,length}));},blocks,update,compact,audit:()=>{check();return audit(manifest);},close:()=>{closed=true;blockCache.close();manifest={version:1,records:[]};}};
}
