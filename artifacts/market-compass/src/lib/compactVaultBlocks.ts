/** Experimental, standalone CompactVault block format v1.
 * Native browser primitives only; no persistent state or live vault migration.
 * Each block is independently compressed and authenticated. The encrypted
 * manifest binds its layout and all read boundaries. Not an OS filesystem.
 */
const MAGIC = new TextEncoder().encode('CVBLOCK1');
const HEADER_BYTES=40, TAG_BYTES=16, NONCE_BYTES=12;
export const BLOCK_BYTES=256*1024;
export const MAX_ARCHIVE_BYTES=64*1024*1024;
export const MAX_RANGE_BYTES=4*1024*1024;
const MAX_MANIFEST_BYTES=64*1024, ROUNDS=310000;
const enc=new TextEncoder(), dec=new TextDecoder('utf-8',{fatal:true});
type Codec='raw'|'gzip';
type Entry=[Codec,number,number];
type Manifest={version:1;blockBytes:number;plainBytes:number;entries:Entry[]};
type Reader={plainBytes:number;blockCount:number;readBlock:(index:number)=>Promise<Uint8Array>;readRange:(start:number,length:number)=>Promise<Uint8Array>;blocks:()=>AsyncGenerator<Uint8Array>};
const fail=():never=>{throw Error('Invalid, damaged or unsupported CompactVault block archive.');};
function ab(bytes:Uint8Array):ArrayBuffer{return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;}
const safeInt=(n:unknown,min:number,max:number):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=min&&n<=max;
async function keyFor(password:string,salt:Uint8Array){
 if(typeof password!=='string'||!password.length)throw Error('Vault password required.');
 const material=await crypto.subtle.importKey('raw',ab(enc.encode(password)),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:ab(salt),iterations:ROUNDS},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
const nonce=()=>crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
const aad=(salt:Uint8Array,index:number,codec:Codec,length:number)=>{
 const out=new Uint8Array(8+16+4+1+4);
 out.set(MAGIC);out.set(salt,8);
 const d=new DataView(out.buffer);d.setUint32(24,index);out[28]=codec==='gzip'?1:0;d.setUint32(29,length);
 return out;
};
async function seal(key:CryptoKey,iv:Uint8Array,context:Uint8Array,bytes:Uint8Array){
 return new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:ab(iv),additionalData:ab(context)},key,ab(bytes)));
}
async function unseal(key:CryptoKey,iv:Uint8Array,context:Uint8Array,bytes:Uint8Array){
 try{return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:ab(iv),additionalData:ab(context)},key,ab(bytes)));}catch{return fail();}
}
async function gzip(bytes:Uint8Array){
 if(typeof CompressionStream==='undefined'||typeof DecompressionStream==='undefined')return null;
 return new Uint8Array(await new Response(new Blob([ab(bytes)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
}
async function gunzip(bytes:Uint8Array,expected:number){
 if(typeof DecompressionStream==='undefined')return fail();
 const reader=new Blob([ab(bytes)]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
 const out=new Uint8Array(expected);let used=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;if(value.length>expected-used)return fail();out.set(value,used);used+=value.length;}if(used!==expected)return fail();return out;}
 catch{return fail();}
 finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
}
function validateManifest(x:unknown):Manifest{
 if(!x||typeof x!=='object'||Array.isArray(x))return fail();
 const m=x as Manifest;
 if(Object.keys(m).sort().join(',')!=='blockBytes,entries,plainBytes,version'||m.version!==1||m.blockBytes!==BLOCK_BYTES||!safeInt(m.plainBytes,0,MAX_ARCHIVE_BYTES)||!Array.isArray(m.entries)||m.entries.length!==Math.ceil(m.plainBytes/BLOCK_BYTES))return fail();
 for(let i=0;i<m.entries.length;i++){
  const e=m.entries[i],size=Math.min(BLOCK_BYTES,m.plainBytes-i*BLOCK_BYTES);
  if(!Array.isArray(e)||e.length!==3||!['raw','gzip'].includes(e[0])||e[1]!==size||!safeInt(e[2],TAG_BYTES+1,size+TAG_BYTES)||e[0]==='raw'&&e[2]!==size+TAG_BYTES||e[0]==='gzip'&&e[2]>=size+TAG_BYTES)return fail();
 }
 return m;
}
/** Reads one source block at a time. The returned Blob retains encrypted
 * output parts; this is not a constant-space streaming writer for huge files.
 */
export async function packBlockArchive(source:Blob,password:string):Promise<Blob>{
 if(!(source instanceof Blob)||!safeInt(source.size,0,MAX_ARCHIVE_BYTES))return fail();
 const salt=crypto.getRandomValues(new Uint8Array(16)),key=await keyFor(password,salt);
 const entries:Entry[]=[],parts:BlobPart[]=[];
 for(let start=0,index=0;start<source.size;start+=BLOCK_BYTES,index++){
  const raw=new Uint8Array(await source.slice(start,start+BLOCK_BYTES).arrayBuffer());
  const compressed=raw.length>=64?await gzip(raw):null;
  const codec:Codec=compressed&&compressed.length<raw.length?'gzip':'raw';
  const iv=nonce(),cipher=await seal(key,iv,aad(salt,index,codec,raw.length),codec==='gzip'?compressed!:raw);
  entries.push([codec,raw.length,cipher.length]);parts.push(ab(iv),ab(cipher));
 }
 const manifest:Manifest={version:1,blockBytes:BLOCK_BYTES,plainBytes:source.size,entries};
 const plain=enc.encode(JSON.stringify(manifest));
 const header=new Uint8Array(HEADER_BYTES),iv=nonce();
 header.set(MAGIC);header.set(salt,8);header.set(iv,24);
 new DataView(header.buffer).setUint32(36,plain.length+TAG_BYTES);
 const encrypted=await seal(key,iv,header,plain);
 return new Blob([ab(header),ab(encrypted),...parts],{type:'application/octet-stream'});
}
/** Authenticates the small manifest before exposing any ranges. Actual block
 * corruption is detected on access, or by iterating blocks() for full audit.
 */
export async function openBlockArchive(archive:Blob,password:string):Promise<Reader>{
 if(!(archive instanceof Blob)||!safeInt(archive.size,HEADER_BYTES+TAG_BYTES+1,MAX_ARCHIVE_BYTES+MAX_MANIFEST_BYTES+65536))return fail();
 const header=new Uint8Array(await archive.slice(0,HEADER_BYTES).arrayBuffer());
 if(!MAGIC.every((v,i)=>header[i]===v))return fail();
 const size=new DataView(header.buffer).getUint32(36);
 if(!safeInt(size,TAG_BYTES+1,MAX_MANIFEST_BYTES)||HEADER_BYTES+size>archive.size)return fail();
 const salt=header.slice(8,24),key=await keyFor(password,salt);
 const plain=await unseal(key,header.slice(24,36),header,new Uint8Array(await archive.slice(HEADER_BYTES,HEADER_BYTES+size).arrayBuffer()));
 let m:Manifest;try{m=validateManifest(JSON.parse(dec.decode(plain)));}catch{return fail();}
 const offsets:number[]=[];let pos=HEADER_BYTES+size;
 for(const e of m.entries){offsets.push(pos);pos+=NONCE_BYTES+e[2];}
 if(pos!==archive.size)return fail();
 const readBlock=async(index:number)=>{
  if(!safeInt(index,0,m.entries.length-1))return fail();
  const [codec,len,cipherLen]=m.entries[index],start=offsets[index];
  const frame=new Uint8Array(await archive.slice(start,start+NONCE_BYTES+cipherLen).arrayBuffer());
  const packed=await unseal(key,frame.slice(0,NONCE_BYTES),aad(salt,index,codec,len),frame.subarray(NONCE_BYTES));
  if(codec==='gzip')return gunzip(packed,len);
  if(packed.length!==len)return fail();return packed;
 };
 const readRange=async(start:number,length:number)=>{
  if(!safeInt(start,0,m.plainBytes)||!safeInt(length,0,MAX_RANGE_BYTES)||length>m.plainBytes-start)return fail();
  const out=new Uint8Array(length);let written=0;
  while(written<length){const absolute=start+written,index=Math.floor(absolute/BLOCK_BYTES),offset=absolute%BLOCK_BYTES;
   const block=await readBlock(index),part=block.subarray(offset,offset+length-written);out.set(part,written);written+=part.length;
  }return out;
 };
 async function* blocks(){for(let i=0;i<m.entries.length;i++)yield await readBlock(i);}
 return {plainBytes:m.plainBytes,blockCount:m.entries.length,readBlock,readRange,blocks};
}
