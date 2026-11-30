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

import {generateKeyPairSync,sign} from 'node:crypto';
import {checkSignedEnrollmentBinding} from '../artifacts/market-compass/src/lib/financeEnrollmentHandoff.ts';
async function signedBindingFixture(){
 const {options}=await bindingFixture();
 const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const spki=publicKey.export({type:'spki',format:'der'}),trustedSpki=Uint8Array.from(spki).buffer;
 const trustedFingerprint=createHash('sha256').update(spki).digest('hex'),credential='S'.repeat(64),now=1796025600000;
 const payload={schema:'finance-enrollment-handoff-v1',keyFingerprint:trustedFingerprint,recipientHash:createHash('sha256').update(credential).digest('hex'),issuedAt:now-1000,expiresAt:now+10000,evidence:options.evidence};
 const envelopeFor=p=>{const text=JSON.stringify(p);return {payload:text,signature:sign('sha256',Buffer.from(text),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')};};
 return {payload,envelopeFor,options:{...options,envelope:envelopeFor(payload),trustedSpki,trustedFingerprint,credential,clock:()=>now}};
}
test('browser accepts Node P-256 signed exact enrollment evidence with independently pinned SPKI',async()=>{
 const {options}=await signedBindingFixture();
 assert.equal((await checkSignedEnrollmentBinding(options)).status,'matched-read-only');
 await assert.rejects(checkSignedEnrollmentBinding({...options,credential:'T'.repeat(64)}));
 await assert.rejects(checkSignedEnrollmentBinding({...options,trustedFingerprint:'0'.repeat(64)}));
 const other=generateKeyPairSync('ec',{namedCurve:'prime256v1'}).publicKey.export({type:'spki',format:'der'});
 await assert.rejects(checkSignedEnrollmentBinding({...options,trustedSpki:Uint8Array.from(other).buffer,trustedFingerprint:createHash('sha256').update(other).digest('hex')}));
 const changed={...options.envelope,payload:options.envelope.payload.replace(options.evidence.sourceDigest,'0'.repeat(64))};
 await assert.rejects(checkSignedEnrollmentBinding({...options,envelope:changed}));
});
test('signed handoff rejects expiry, future issue, excessive lifetime and session expiry during reads',async()=>{
 const {payload,envelopeFor,options}=await signedBindingFixture();
 await assert.rejects(checkSignedEnrollmentBinding({...options,clock:()=>payload.expiresAt}));
 await assert.rejects(checkSignedEnrollmentBinding({...options,clock:()=>payload.issuedAt-1}));
 await assert.rejects(checkSignedEnrollmentBinding({...options,envelope:envelopeFor({...payload,expiresAt:payload.issuedAt+900001})}));
 let now=options.clock();
 await assert.rejects(checkSignedEnrollmentBinding({...options,clock:()=>now,read:async()=>{const record=await options.read();now=payload.expiresAt;return record;}}));
});

import {commitReviewedMatchingEnrollment} from '../artifacts/market-compass/src/lib/financeEnrollmentAtomic.ts';
async function atomicFixture(){
 const {options,payload,envelopeFor}=await signedBindingFixture();
 let record=await options.read(),recovery=null,commits=0;
 const status={authorityId:id,revision:0,rowCount:1,accountCount:1};
 const client={status:async()=>({...status}),pull:async()=>options.snapshot};
 const storage={read:async()=>record,commit:async(expected,next,active)=>{
  if(!active()||JSON.stringify(record)!==JSON.stringify(expected)||recovery)return false;
  recovery=record;record=next;commits++;return true;
 }};
 return {options:{...options,approved:true,client,storage},payload,envelopeFor,status,storage,read:()=>record,recovery:()=>recovery,commits:()=>commits,replace:x=>{record=x}};
}
test('atomic matching enrollment retires approved journal, preserves personal fields and encrypted recovery',async()=>{
 const f=await atomicFixture(),old=f.read(),plain=await decryptWorkspace(old,f.options.password);
 assert.deepEqual(await commitReviewedMatchingEnrollment(f.options),{status:'enrolled',revision:0,retired:1});
 const next=await decryptWorkspace(f.read(),f.options.password);
 assert.deepEqual(next,{...plain,financeOutbox:emptyFinanceOutbox(),financeSync:{version:1,authorityId:id,revision:0,prepared:null}});
 assert.deepEqual(f.recovery(),old);assert.equal(f.commits(),1);
 await assert.rejects(commitReviewedMatchingEnrollment(f.options));
 assert.equal(f.commits(),1);
});
test('atomic enrollment refuses missing approval, failed commit and changed authority',async()=>{
 const f=await atomicFixture(),old=f.read();
 await assert.rejects(commitReviewedMatchingEnrollment({...f.options,approved:false}));
 await assert.rejects(commitReviewedMatchingEnrollment({...f.options,storage:{...f.storage,commit:async()=>false}}));
 let calls=0;
 await assert.rejects(commitReviewedMatchingEnrollment({...f.options,client:{...f.options.client,status:async()=>({...f.status,revision:++calls===1?0:1})}}));
 assert.deepEqual(f.read(),old);assert.equal(f.recovery(),null);assert.equal(f.commits(),0);
});
test('atomic enrollment rejects a signed but nonmatching baseline, concurrent edits and expiry',async()=>{
 const f=await atomicFixture(),old=f.read(),snapshot={...f.options.snapshot,rows:[{...row,amount:99}]};
 const baselineDigest=await enrollmentBaselineDigest(snapshot);
 const envelope=f.envelopeFor({...f.payload,evidence:{...f.payload.evidence,baselineDigest}});
 await assert.rejects(commitReviewedMatchingEnrollment({...f.options,envelope,client:{...f.options.client,pull:async()=>snapshot}}));
 const changed=await encryptWorkspace({...await decryptWorkspace(old,f.options.password),personalTasks:[]},f.options.password);
 let calls=0;
 await assert.rejects(commitReviewedMatchingEnrollment({...f.options,client:{...f.options.client,status:async()=>{if(++calls===2)f.replace(changed);return f.status;}}}));
 assert.deepEqual(f.read(),changed);assert.equal(f.commits(),0);
 f.replace(old);let now=f.options.clock();
 await assert.rejects(commitReviewedMatchingEnrollment({...f.options,clock:()=>now,client:{...f.options.client,status:async()=>{now=f.payload.expiresAt;return f.status;}}}));
 assert.deepEqual(f.read(),old);assert.equal(f.recovery(),null);
});

import {parseSignedEnrollmentInput} from '../artifacts/market-compass/src/lib/financeEnrollmentInput.ts';
test('signed enrollment inputs are bounded and require separately supplied trust',()=>{
 const envelope={payload:'{"synthetic":true}',signature:'A'.repeat(86)};
 const valid=[JSON.stringify(envelope),btoa('synthetic SPKI'),'A'.repeat(64),'S'.repeat(64)];
 const result=parseSignedEnrollmentInput(...valid);
 assert.deepEqual(result.envelope,envelope);assert.equal(result.trustedFingerprint,'a'.repeat(64));
 assert.equal(new TextDecoder().decode(result.trustedSpki),'synthetic SPKI');
 for(const args of [
  [JSON.stringify({...envelope,key:'untrusted'}),...valid.slice(1)],
  ['x'.repeat(8193),...valid.slice(1)],
  [valid[0],'invalid!',...valid.slice(2)],
  [valid[0],valid[1],'',valid[3]],
  [valid[0],valid[1],valid[2],'short'],
  [JSON.stringify({...envelope,signature:'x'}),...valid.slice(1)]
 ])assert.throws(()=>parseSignedEnrollmentInput(...args));
});
