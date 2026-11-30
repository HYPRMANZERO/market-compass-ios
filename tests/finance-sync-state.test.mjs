import test from 'node:test';
import assert from 'node:assert/strict';
import {enrollmentComparison,enrollMatchingBaseline,prepareNextFinanceSend,acceptFinanceReceipt} from '../artifacts/market-compass/src/lib/financeSyncState.ts';
import {createFinanceSyncClient,PERSONAL_SYNC_ORIGIN} from '../artifacts/market-compass/src/lib/financeSyncClient.ts';
import {captureFinanceChange,emptyFinanceOutbox} from '../artifacts/market-compass/src/lib/financeOutbox.ts';
import {encryptWorkspace,decryptWorkspace} from '../artifacts/market-compass/src/lib/localVault.ts';
const id='a'.repeat(32),at='2026-11-30T08:00:00.000Z';
const account={id:'a1',name:'Synthetic lender',balance:'5000',apr:'12',minimumPayment:'100'};
const row={id:'r1',date:'2026-11-26',recordedAt:at,kind:'expense',category:'other',description:'Synthetic expense',paidVia:'Test',amount:10,currency:'ZAR'};
const remote={authorityId:id,revision:4,rows:[row],accounts:[account]};
const workspace=()=>({currency:'ZAR',expenseEntries:[row],accounts:[account],financeOutbox:emptyFinanceOutbox(),personalTasks:[{text:'not shared'}]});
const enrolled=()=>enrollMatchingBaseline(workspace(),remote,true);
test('matching baseline requires explicit consent; differing histories never merge automatically',()=>{
 assert.equal(enrollmentComparison(workspace(),remote).requiresReview,false);
 assert.throws(()=>enrollMatchingBaseline(workspace(),remote,false));
 const local={...workspace(),expenseEntries:[{...row,amount:20},{...row,id:'r2'}]};
 const diff=enrollmentComparison(local,remote);
 assert.deepEqual(diff.ledger,{matched:0,localOnly:1,remoteOnly:0,conflicts:1});
 assert.equal(diff.requiresReview,true);assert.throws(()=>enrollMatchingBaseline(local,remote,true));
 assert.equal(enrolled().financeSync.authorityId,id);
 assert.deepEqual(enrolled().personalTasks,workspace().personalTasks);
});
test('prepare survives encryption, retry stays exact, verified receipt removes only head',async()=>{
 let base=enrolled();
 const changed=captureFinanceChange(base,{...base,expenseEntries:[row,{...row,id:'r2',amount:12}]},'op1',at);
 const prepared=prepareNextFinanceSend(changed);
 const record=await encryptWorkspace(prepared,'synthetic test passphrase');
 assert.ok(!JSON.stringify(record).includes('Synthetic expense'));
 const restored=await decryptWorkspace(record,'synthetic test passphrase');
 assert.deepEqual(prepareNextFinanceSend(restored),prepared);
 const newer=captureFinanceChange(restored,{...restored,accounts:[{...account,balance:'4800'}]},'op2',at);
 const receipt={operationId:'op1',authorityId:id,revision:5,count:1,status:'replayed'};
 assert.throws(()=>acceptFinanceReceipt(newer,{...receipt,operationId:'op2'}));
 assert.throws(()=>acceptFinanceReceipt(newer,{...receipt,count:2}));
 const ack=acceptFinanceReceipt(newer,receipt);
 assert.equal(ack.financeOutbox.changes.length,1);assert.equal(ack.financeOutbox.changes[0].id,'op2');assert.equal(ack.financeSync.revision,5);assert.equal(ack.financeSync.prepared,null);
 assert.deepEqual(ack.expenseEntries,newer.expenseEntries);assert.deepEqual(ack.accounts,newer.accounts);
 assert.equal(prepareNextFinanceSend(ack).financeSync.prepared.baseRevision,5);
});
test('pull validates all pages and both collections before returning a snapshot',async()=>{
 const rows=Array.from({length:51},(_,i)=>({...row,id:'r'+i}));const requests=[];
 const c=createFinanceSyncClient({edition:'personal',pageOrigin:PERSONAL_SYNC_ORIGIN,credential:'L'.repeat(64),fetchImpl:async(_,opts)=>{
  const input=JSON.parse(opts.body);requests.push(input);
  const items=(input.collection==='rows'?rows:[account]).slice(input.offset,input.offset+50);
  const next=input.offset+items.length,limit=input.collection==='rows'?rows.length:1;
  return Response.json({ok:true,status:'page-v2',authorityId:id,revision:4,collection:input.collection,offset:input.offset,items,nextOffset:next<limit?next:null});
 }});
 assert.deepEqual(await c.pull({authorityId:id,revision:4,rowCount:51,accountCount:1}),{authorityId:id,revision:4,rows,accounts:[account]});
 assert.deepEqual(requests.map(r=>[r.collection,r.offset]),[['rows',0],['rows',50],['accounts',0]]);
});
test('mixed revision, duplicate, or truncated page rejects complete pull',async()=>{
 for(const patch of [{revision:5},{items:[row,row]},{items:[]},{authorityId:'b'.repeat(32)}]){
  const c=createFinanceSyncClient({edition:'personal',pageOrigin:PERSONAL_SYNC_ORIGIN,credential:'L'.repeat(64),fetchImpl:async()=>Response.json({ok:true,status:'page-v2',authorityId:id,revision:4,collection:'rows',offset:0,items:[row],nextOffset:null,...patch})});
  await assert.rejects(c.pull({authorityId:id,revision:4,rowCount:1,accountCount:0}));
 }
});

import {createHash} from 'node:crypto';
import {checkEnrollmentVaultBinding,enrollmentBaselineDigest} from '../artifacts/market-compass/src/lib/financeEnrollmentBinding.ts';
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function bindingFixture(){
 const local=captureFinanceChange(workspace(),{...workspace(),expenseEntries:[{...row,amount:11}]},'pending-enroll',at);
 const password='synthetic binding passphrase',record=await encryptWorkspace(local,password);
 const snapshot={authorityId:id,revision:0,rows:local.expenseEntries,accounts:local.accounts};
 const baselineDigest=sha({schema:'initial-finance-baseline-v1',authorityId:id,state:{revision:0,rows:snapshot.rows,accounts:snapshot.accounts,receipts:[]}});
 const evidence={schema:'finance-enrollment-evidence-v1',authorityId:id,revision:0,sourceDigest:sha(record),journalDigest:'b'.repeat(64),pending:1,reviewDigest:'c'.repeat(64),baselineDigest,rowCount:1,accountCount:1};
 return {local,record,options:{evidence,snapshot,password,isActive:()=>true,read:async()=>record}};
}
test('enrollment binding verifies exact saved export and backend digest without clearing anything',async()=>{
 const {local,record,options}=await bindingFixture();
 const result=await checkEnrollmentVaultBinding(options);
 assert.deepEqual(result,{status:'matched-read-only',sourceDigest:options.evidence.sourceDigest,baselineDigest:options.evidence.baselineDigest,pending:1});
 assert.deepEqual(await decryptWorkspace(record,options.password),local);
 const reversed={...options.snapshot,rows:options.snapshot.rows.map(r=>Object.fromEntries(Object.entries(r).reverse()))};
 assert.equal(await enrollmentBaselineDigest(reversed),options.evidence.baselineDigest);
});
test('enrollment binding rejects new encrypted saves, stale remote snapshot, wrong password and malformed evidence',async()=>{
 const {local,options}=await bindingFixture();
 const newRecord=await encryptWorkspace(local,options.password);
 await assert.rejects(checkEnrollmentVaultBinding({...options,read:async()=>newRecord}));
 await assert.rejects(checkEnrollmentVaultBinding({...options,password:'wrong'}));
 for(const snapshot of [{...options.snapshot,revision:1},{...options.snapshot,authorityId:'d'.repeat(32)},{...options.snapshot,rows:[{...row,amount:99}]}]){
  await assert.rejects(checkEnrollmentVaultBinding({...options,snapshot}));
 }
 for(const evidence of [{...options.evidence,pending:2},{...options.evidence,baselineDigest:'0'.repeat(64)},{...options.evidence,reviewDigest:'invalid'}]){
  await assert.rejects(checkEnrollmentVaultBinding({...options,evidence}));
 }
});
test('enrollment binding rejects concurrent workspace replacement and locked session',async()=>{
 const {local,record,options}=await bindingFixture();
 const replacement=await encryptWorkspace({...local,personalTasks:[]},options.password);
 let reads=0;
 await assert.rejects(checkEnrollmentVaultBinding({...options,read:async()=>++reads===1?record:replacement}));
 let active=true;
 await assert.rejects(checkEnrollmentVaultBinding({...options,isActive:()=>active,read:async()=>{active=false;return record;}}));
});
