/** Session-managed sender. The active app's single save coordinator owns
 * all writes; this module never opens IndexedDB or writes over React state.
 * commit must resolve only after the exact transition is durably saved.
 */
import {prepareNextFinanceSend,acceptFinanceReceipt,type SyncWorkspace} from './financeSyncState.ts';
import type {PreparedFinanceMutation,SyncReceipt} from './financeSyncClient.ts';
export async function runFinanceSessionStep<T extends SyncWorkspace>({current,commit,verifySaved,send,isActive}:{
 current:()=>T;
 commit:(expected:T,next:T)=>Promise<void>;
 verifySaved:(expected:T)=>Promise<void>;
 send:(op:PreparedFinanceMutation)=>Promise<SyncReceipt>;
 isActive:()=>boolean;
}):Promise<{status:'idle'|'acknowledged';revision:number}>{
 const active=()=>{if(!isActive())throw Error('Vault session ended. Pending changes remain available for retry.');};
 active();
 const original=current();
 await verifySaved(original);
 active();
 if(current()!==original)throw Error('Workspace changed. Wait for the next saved state.');
 if(!original.financeSync)throw Error('Ledger enrollment required.');
 const prepared=prepareNextFinanceSend(original);
 const op=prepared.financeSync?.prepared;
 if(!op)return {status:'idle',revision:original.financeSync.revision};
 if(prepared!==original)await commit(original,prepared);
 active();
 await verifySaved(prepared);
 active();
 if(current()!==prepared)throw Error('Workspace changed before transmission. Retry saved operation.');
 const receipt=await send(op);
 active();
 // New edits during network activity stay in the current workspace; the
 // receipt can remove only the matching prepared queue head.
 const latest=current();
 const acknowledged=acceptFinanceReceipt(latest,receipt);
 await commit(latest,acknowledged);
 active();
 return {status:'acknowledged',revision:receipt.revision};
}
