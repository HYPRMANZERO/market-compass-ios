/** One durable synchronization step for an exclusively managed vault session.
 * A prepared body must reach IndexedDB before send; a receipt must reach
 * IndexedDB before success. Do not activate until all workspace writers use
 * the compare-and-swap protocol and the app owns the session lifecycle.
 */
import {compareAndSwapVault,readVault,encryptWorkspace,decryptWorkspace,type EncryptedRecord} from './localVault.ts';
import {acceptFinanceReceipt,prepareNextFinanceSend,type SyncWorkspace} from './financeSyncState.ts';
import type {PreparedFinanceMutation,SyncReceipt} from './financeSyncClient.ts';
type VaultAccess={read:()=>Promise<EncryptedRecord|null>;compareAndSwap:(expected:EncryptedRecord|null,next:EncryptedRecord)=>Promise<boolean>};
const defaultAccess:VaultAccess={read:readVault,compareAndSwap:compareAndSwapVault};
export type DurableSyncResult={status:'idle'|'acknowledged';revision:number};
export async function runDurableFinanceSyncStep({
 password,send,isActive,storage=defaultAccess
}:{
 password:string;send:(op:PreparedFinanceMutation)=>Promise<SyncReceipt>;
 isActive:()=>boolean;storage?:VaultAccess;
}):Promise<DurableSyncResult>{
 const active=()=>{if(!isActive())throw Error('Vault session ended. Preserve pending changes.');};
 active();
 const original=await storage.read();
 if(!original)throw Error('Encrypted workspace unavailable.');
 const workspace=await decryptWorkspace<SyncWorkspace>(original,password);
 active();
 if(!workspace.financeSync)throw Error('Ledger enrollment required.');
 const prepared=prepareNextFinanceSend(workspace);
 const op=prepared.financeSync?.prepared;
 if(!op)return {status:'idle',revision:workspace.financeSync.revision};
 if(prepared!==workspace){
  const next=await encryptWorkspace(prepared,password);
  active();
  if(!await storage.compareAndSwap(original,next))throw Error('Vault changed before send. Retry from saved state.');
 }
 // Never regenerate an operation from a network status or guessed revision.
 // If the app locks or closes here the persisted exact operation remains.
 active();
 const receipt=await send(op);
 active();
 // Re-read the latest disk state so later queued edits can be preserved.
 // Compare-and-swap prevents a receipt from overwriting a newer commit.
 for(let attempt=0;attempt<3;attempt++){
  active();
  const current=await storage.read();
  if(!current)throw Error('Encrypted workspace unavailable. Preserve pending changes.');
  const latest=await decryptWorkspace<SyncWorkspace>(current,password);
  active();
  const acknowledged=acceptFinanceReceipt(latest,receipt);
  const encrypted=await encryptWorkspace(acknowledged,password);
  active();
  if(await storage.compareAndSwap(current,encrypted))return {status:'acknowledged',revision:receipt.revision};
 }
 throw Error('Acknowledgement not saved; retry the exact pending operation.');
}
