/** Local-only encrypted workspace. Format is versioned for future migrations.
 * AES-256-GCM after gzip; PBKDF2-SHA-256 derives a key from a user passphrase.
 * No password or encryption key is persisted.
 */
const DATABASE = 'market-compass-local-vault';
const OBJECT_STORE = 'records';
const RECORD_KEY = 'workspace';
const ROUNDS = 310_000;
// Provisional bounded restore budget; retain oversized legacy backups unchanged.
export const MAX_VAULT_PLAIN_BYTES = 64 * 1024 * 1024;
const MAX_PACKED_BYTES = MAX_VAULT_PLAIN_BYTES + 1024 * 1024;
const MAX_CIPHERTEXT_CHARS = Math.ceil((MAX_PACKED_BYTES + 16) / 3) * 4;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type EncryptedRecord = {
  version: 1 | 2;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  compression: 'gzip' | 'none';
  originalBytes?: number;
  packedBytes?: number;
  salt: string;
  iv: string;
  ciphertext: string;
  updatedAt: string;
};

function bytesToBase64(bytes: Uint8Array): string {
  let text = '';
  // Chunked encoding prevents large backup files from exceeding apply argument limits.
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function buffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
async function derive(password: string, salt: Uint8Array, iterations = ROUNDS): Promise<CryptoKey> {
  if (!password) throw new Error('Enter the vault password.');
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: buffer(salt), iterations, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function compress(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') throw new Error('Gzip compression is unavailable in this browser.');
  const stream = new CompressionStream('gzip');
  const output = new Response(new Blob([buffer(bytes)]).stream().pipeThrough(stream)).arrayBuffer();
  return new Uint8Array(await output);
}
async function decompress(bytes: Uint8Array, limit: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error('Gzip decompression is unavailable in this browser.');
  const stream = new DecompressionStream('gzip');
  const reader = new Blob([buffer(bytes)]).stream().pipeThrough(stream).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > limit - total) throw new Error('Vault decompression exceeds restore budget.');
      chunks.push(value);
      total += value.byteLength;
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally { reader.releaseLock(); }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength; }
  return output;
}
/** CompactVault-inspired adaptive packing: use gzip only when it wins. */
export async function encryptWorkspace(value: unknown, password: string): Promise<EncryptedRecord> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(password, salt);
  const plain = encoder.encode(JSON.stringify(value));
  if (plain.byteLength > MAX_VAULT_PLAIN_BYTES) throw new Error('Workspace exceeds the current vault size budget; preserve existing backups.');
  const zipped = typeof CompressionStream === 'undefined' ? plain : await compress(plain);
  const useGzip = zipped.length < plain.length;
  const packed = useGzip ? zipped : plain;
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buffer(iv) }, key, buffer(packed));
  return { version: 2, kdf: 'PBKDF2-SHA256', iterations: ROUNDS, cipher: 'AES-256-GCM', compression: useGzip ? 'gzip' : 'none',
    originalBytes: plain.byteLength, packedBytes: packed.byteLength,
    salt: bytesToBase64(salt), iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(ciphertext)), updatedAt: new Date().toISOString() };
}
export function validateRecord(value: unknown): asserts value is EncryptedRecord {
  if (!value || typeof value !== 'object') throw new Error('Invalid encrypted vault file.');
  const v = value as Partial<EncryptedRecord>;
  if ((v.version !== 1 && v.version !== 2) || v.kdf !== 'PBKDF2-SHA256' || v.cipher !== 'AES-256-GCM' ||
      (v.compression !== 'gzip' && !(v.version === 2 && v.compression === 'none')) ||
      v.iterations !== ROUNDS || typeof v.salt !== 'string' || typeof v.iv !== 'string' ||
      typeof v.ciphertext !== 'string' || typeof v.updatedAt !== 'string') {
    throw new Error('Unsupported or damaged encrypted vault file.');
  }
  if (v.salt.length !== 24 || v.iv.length !== 16) throw new Error('Invalid vault metadata.');
  if (v.ciphertext.length < 24 || v.ciphertext.length > MAX_CIPHERTEXT_CHARS) throw new Error('Invalid or oversized vault metadata.');
  if (v.version === 2 && (!Number.isSafeInteger(v.originalBytes) || !Number.isSafeInteger(v.packedBytes) ||
    (v.originalBytes ?? -1) < 0 || (v.packedBytes ?? -1) < 0 ||
    (v.originalBytes ?? Infinity) > MAX_VAULT_PLAIN_BYTES || (v.packedBytes ?? Infinity) > MAX_PACKED_BYTES ||
    (v.compression === 'none' && v.originalBytes !== v.packedBytes))) throw new Error('Invalid compression metadata.');
}
export async function decryptWorkspace<T>(record: EncryptedRecord, password: string): Promise<T> {
  validateRecord(record);
  const salt = base64ToBytes(record.salt); const iv = base64ToBytes(record.iv);
  if (salt.length !== 16 || iv.length !== 12) throw new Error('Invalid vault metadata.');
  const key = await derive(password, salt, record.iterations);
  try {
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buffer(iv) }, key, buffer(base64ToBytes(record.ciphertext)));
    const packed = new Uint8Array(decrypted);
    if (record.version === 2 && record.packedBytes !== packed.length) throw new Error('Damaged compressed payload');
    const plaintext = record.compression === 'gzip' ? await decompress(packed, record.version === 2 ? record.originalBytes! : MAX_VAULT_PLAIN_BYTES) : packed;
    if (record.version === 2 && record.originalBytes !== plaintext.length) throw new Error('Damaged decompressed payload');
    return JSON.parse(decoder.decode(plaintext)) as T;
  } catch { throw new Error('Incorrect password or damaged encrypted vault.'); }
}
export function compressionSummary(record: EncryptedRecord | null): string {
  if (!record || record.originalBytes === undefined || record.packedBytes === undefined) return 'Compression report available after next save';
  const saved = record.originalBytes - record.packedBytes;
  const percent = record.originalBytes ? Math.max(0, (saved / record.originalBytes) * 100) : 0;
  return `${record.compression === 'gzip' ? 'Adaptive gzip' : 'Raw (smaller than gzip)'} · ${percent.toFixed(1)}% saved · ${record.originalBytes.toLocaleString()} → ${record.packedBytes.toLocaleString()} bytes before encryption`;
}
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(OBJECT_STORE)) request.result.createObjectStore(OBJECT_STORE); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Cannot open local storage'));
  });
}
const AUTHORITY_KEY='workspace-journal-authority';
const ROLLBACK_PREFIX='workspace-legacy-rollback-';
export type JournalAuthority={
  version:1;
  kind:'compactvault-journal';
  namespace:string;
  nonce:string;
  activatedAt:string;
};
export type WorkspaceAuthority=
  | {kind:'legacy';record:EncryptedRecord|null}
  | {kind:'journal';pointer:JournalAuthority}
  | {kind:'conflict';pointer:JournalAuthority;legacy:EncryptedRecord|null};
function validPointer(value:unknown):value is JournalAuthority{
  if(!value||typeof value!=='object')return false;
  const v=value as Partial<JournalAuthority>;
  return v.version===1&&v.kind==='compactvault-journal'&&typeof v.namespace==='string'&&/^migration-[0-9a-f-]{36}$/.test(v.namespace)&&typeof v.nonce==='string'&&/^[0-9a-f]{32}$/.test(v.nonce)&&typeof v.activatedAt==='string'&&Number.isFinite(Date.parse(v.activatedAt))&&Object.keys(v).sort().join(',')==='activatedAt,kind,namespace,nonce,version';
}
export function sameJournalAuthority(a:JournalAuthority,b:JournalAuthority){
 return a.version===b.version&&a.kind===b.kind&&a.namespace===b.namespace&&a.nonce===b.nonce&&a.activatedAt===b.activatedAt;
}
function sameRecord(a:EncryptedRecord|null,b:EncryptedRecord|null){
 if(!a||!b)return a===b;
 return a.version===b.version&&a.kdf===b.kdf&&a.iterations===b.iterations&&a.cipher===b.cipher&&a.compression===b.compression&&a.originalBytes===b.originalBytes&&a.packedBytes===b.packedBytes&&a.salt===b.salt&&a.iv===b.iv&&a.ciphertext===b.ciphertext&&a.updatedAt===b.updatedAt;
}
function authorityOf(raw:unknown,marker:unknown):WorkspaceAuthority{
 if(marker!==undefined&&marker!==null){
  if(!validPointer(marker))throw Error('CompactVault authority marker is damaged. Preserve website data.');
  if(validPointer(raw)&&sameJournalAuthority(raw,marker))return {kind:'journal',pointer:marker};
  // Older cached clients may still have an unlocked legacy workspace. Never
  // silently select their replacement or the journal after detecting this.
  let legacy:EncryptedRecord|null=null;
  try{validateRecord(raw);legacy=raw;}catch{/* Invalid or missing legacy state; preserve both stores. */}
  return {kind:'conflict',pointer:marker,legacy};
 }
 if(raw===undefined||raw===null)return {kind:'legacy',record:null};
 validateRecord(raw);
 return {kind:'legacy',record:raw};
}
async function authorityTransaction<T>(mode:IDBTransactionMode,fn:(store:IDBObjectStore,state:WorkspaceAuthority,set:(v:T)=>void)=>void):Promise<T>{
 const db=await openDb();
 try{
  return await new Promise<T>((resolve,reject)=>{
   let tx:IDBTransaction;
   if(mode==='readwrite'){try{tx=db.transaction(OBJECT_STORE,mode,{durability:'strict'});}catch{tx=db.transaction(OBJECT_STORE,mode);}}
   else tx=db.transaction(OBJECT_STORE,mode);
   const store=tx.objectStore(OBJECT_STORE);
   let value:T,ready=false,failure:unknown;
   tx.oncomplete=()=>ready?resolve(value):reject(Error('Vault transaction did not complete.'));
   tx.onabort=()=>reject(failure??tx.error??Error('Vault transaction aborted.'));
   const raw=store.get(RECORD_KEY),marker=store.get(AUTHORITY_KEY);
   let n=0;
   function loaded(){
    if(++n!==2)return;
    try{fn(store,authorityOf(raw.result,marker.result),v=>{value=v;ready=true;});}
    catch(e){failure=e;try{tx.abort();}catch{reject(e);}}
   }
   raw.onsuccess=loaded;marker.onsuccess=loaded;
  });
 }finally{db.close();}
}
export async function readWorkspaceAuthority(){
 return authorityTransaction<WorkspaceAuthority>('readonly',(_store,state,set)=>set(state));
}
export async function readVault():Promise<EncryptedRecord|null>{
 const state=await readWorkspaceAuthority();
 if(state.kind!=='legacy')throw Error('The CompactVault journal is authoritative. Use the journal-aware app.');
 return state.record;
}
export async function writeVault(record:EncryptedRecord):Promise<void>{
 validateRecord(record);
 return authorityTransaction<void>('readwrite',(store,state,set)=>{
  if(state.kind!=='legacy')throw Error('Legacy writes are disabled while CompactVault is authoritative.');
  store.put(record,RECORD_KEY);set(undefined);
 });
}
/** Exact legacy compare-and-swap for a journal-aware application. */
export async function writeVaultIfCurrent(expected:EncryptedRecord|null,record:EncryptedRecord):Promise<void>{
 validateRecord(record);
 return authorityTransaction<void>('readwrite',(store,state,set)=>{
  if(state.kind!=='legacy'||!sameRecord(state.record,expected))throw Error('Workspace changed in another session. Reopen before saving.');
  store.put(record,RECORD_KEY);set(undefined);
 });
}
/** Called only after the isolated journal has been fully restored and verified.
 * Legacy source, rollback, marker and pointer are switched in one transaction.
 * Older clients that unlock after this point cannot decrypt the pointer.
 */
export async function activateJournalAuthority(expected:EncryptedRecord,pointer:JournalAuthority):Promise<void>{
 validateRecord(expected);if(!validPointer(pointer))throw Error('Invalid journal authority.');
 return authorityTransaction<void>('readwrite',(store,state,set)=>{
  if(state.kind!=='legacy'||!sameRecord(state.record,expected))throw Error('Legacy workspace changed; migration not activated.');
  store.add(expected,ROLLBACK_PREFIX+pointer.nonce);
  store.add(pointer,AUTHORITY_KEY);
  store.put(pointer,RECORD_KEY);set(undefined);
 });
}
export async function assertJournalAuthority(pointer:JournalAuthority):Promise<void>{
 const state=await readWorkspaceAuthority();
 if(state.kind!=='journal'||!sameJournalAuthority(state.pointer,pointer))throw Error('Vault authority changed in another session. Both copies must be preserved; reopen for recovery.');
}
export async function readJournalRollback(pointer:JournalAuthority):Promise<EncryptedRecord>{
 if(!validPointer(pointer))throw Error('Invalid journal authority.');
 const db=await openDb();
 try{return await new Promise<EncryptedRecord>((resolve,reject)=>{
  const tx=db.transaction(OBJECT_STORE,'readonly'),req=tx.objectStore(OBJECT_STORE).get(ROLLBACK_PREFIX+pointer.nonce);
  req.onsuccess=()=>{try{validateRecord(req.result);resolve(req.result);}catch(e){reject(e);}};
  req.onerror=()=>reject(req.error);
 });}finally{db.close();}
}
/** Explicit restore only. Retains the old journal database and legacy backup;
 * a conflicting older-client record gets its own immutable recovery slot.
 */
export async function restoreWorkspaceAuthority(expected:WorkspaceAuthority,record:EncryptedRecord):Promise<void>{
 validateRecord(record);
 return authorityTransaction<void>('readwrite',(store,state,set)=>{
  if(expected.kind==='legacy'){
   if(state.kind!=='legacy'||!sameRecord(state.record,expected.record))throw Error('Workspace changed; restore cancelled.');
   if(state.record)store.add(state.record,'workspace-restore-rollback-'+crypto.randomUUID());
  }else{
   if(state.kind==='legacy'||state.kind!==expected.kind||!sameJournalAuthority(state.pointer,expected.pointer))throw Error('Workspace authority changed; restore cancelled.');
   if(state.kind==='conflict'){
    if(expected.kind!=='conflict'||!sameRecord(state.legacy,expected.legacy))throw Error('Conflicting workspace changed; restore cancelled.');
    if(state.legacy)store.add(state.legacy,'workspace-restore-rollback-'+crypto.randomUUID());
   }
   // Retain pointer as a recovery reference, not as active authority.
   store.add(state.pointer,'workspace-retired-journal-'+state.pointer.nonce);
   store.delete(AUTHORITY_KEY);
  }
  store.put(record,RECORD_KEY);set(undefined);
 });
}
export function downloadVault(record: EncryptedRecord): void {
  const blob = new Blob([JSON.stringify(record)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const element = document.createElement('a'); element.href = url;
  element.download = `market-compass-${new Date().toISOString().slice(0, 10)}.mc-vault.json`;
  document.body.appendChild(element); element.click(); element.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}


/** Export via iOS Share sheet when available; use download on other browsers. */
export async function shareVaultToFiles(record: EncryptedRecord): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const filename = `market-compass-${new Date().toISOString().replace(/[:.]/g, '-')}.mc-vault.json`;
  const file = new File([JSON.stringify(record)], filename, { type: 'application/json' });
  if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Encrypted Market Compass backup' });
      // A successful share means it was passed to the recipient, not that Files stored it.
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      throw e;
    }
  }
  downloadVault(record);
  return 'downloaded';
}

const DAILY_PREFIX = 'daily-backup-';
/** Keep seven encrypted daily restore points in IndexedDB, separately from live workspace. */
export async function storeDailySnapshot(record: EncryptedRecord, date: string): Promise<void> {
  validateRecord(record);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid backup date');
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OBJECT_STORE, 'readwrite');
      const store = tx.objectStore(OBJECT_STORE);
      store.put(record, DAILY_PREFIX + date);
      const request = store.getAllKeys();
      request.onsuccess = () => {
        const keys = request.result.filter((key): key is string => typeof key === 'string' && key.startsWith(DAILY_PREFIX)).sort();
        for (const key of keys.slice(0, Math.max(0, keys.length - 7))) store.delete(key);
      };
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
