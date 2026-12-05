import test from 'node:test';
import assert from 'node:assert/strict';
import {encryptWorkspace,decryptWorkspace} from '../artifacts/market-compass/src/lib/localVault.ts';
import {rehearseLegacyMigration,restoreJournalWorkspace,openJournalWorkspace} from '../artifacts/market-compass/src/lib/compactVaultMigration.ts';
import {openCompactJournal} from '../artifacts/market-compass/src/lib/compactVaultJournal.ts';
const password='synthetic-migration-password-only';
function backend(){
 let head=null,previous=null,blocks=new Map();
 return {fail:false,async state(){return structuredClone({head,previous});},async block(id){return structuredClone(blocks.get(id));},async commit(expected,next,added){
  if((head?.id??null)!==expected)return false;
  if(this.fail)throw Error('injected commit failure');
  const staged=new Map(blocks);for(const b of added){if(staged.has(b.id))throw Error('duplicate');staged.set(b.id,structuredClone(b));}
  blocks=staged;previous=head;head=structuredClone(next);return true;
 },async compact(){throw Error('migration must not compact');}};
}
const fixture={accounts:[{id:'synthetic',amount:'19.20',currency:'ZAR'}],drafts:[],queue:[{id:'example',metadata:{note:'€ 🧭 café'}}],unknownFutureField:{enabled:false,number:0,nothing:null},text:'repeat '.repeat(2000)};
test('v2 encrypted workspace migration preserves all fields and leaves the encrypted source unchanged',async()=>{
 const source=await encryptWorkspace(fixture,password),before=JSON.stringify(source),store=backend();
 const result=await rehearseLegacyMigration(source,password,store);
 assert.deepEqual(result,{verified:true,fields:Object.keys(fixture).length,sourceVersion:2,sourcePreserved:true});
 assert.equal(JSON.stringify(source),before);
 const j=await openCompactJournal(store,password);assert.deepEqual(await restoreJournalWorkspace(j),fixture);j.close();
 await assert.rejects(rehearseLegacyMigration(source,password,store),/empty isolated journal/);
 assert.deepEqual(await decryptWorkspace(source,password),fixture);
});
test('legacy version 1 gzip records remain recoverable',async()=>{
 const source=await encryptWorkspace(fixture,password);
 assert.equal(source.compression,'gzip');
 const {originalBytes,packedBytes,...old}=source;const legacy={...old,version:1};
 const store=backend();assert.equal((await rehearseLegacyMigration(legacy,password,store)).sourceVersion,1);
 const j=await openCompactJournal(store,password);assert.deepEqual(await restoreJournalWorkspace(j),fixture);j.close();
});
test('incorrect password, invalid schema and interrupted writes leave original data intact',async()=>{
 const source=await encryptWorkspace(fixture,password),before=JSON.stringify(source),store=backend();
 await assert.rejects(rehearseLegacyMigration(source,'wrong',store));assert.equal((await store.state()).head,null);
 const invalid=await encryptWorkspace({accounts:[],drafts:[]},password);
 await assert.rejects(rehearseLegacyMigration(invalid,password,store));assert.equal((await store.state()).head,null);
 store.fail=true;await assert.rejects(rehearseLegacyMigration(source,password,store),/injected/);
 assert.equal((await store.state()).head,null);assert.equal(JSON.stringify(source),before);
 assert.deepEqual(await decryptWorkspace(source,password),fixture);
});

test('workspace adapter writes only changed fields and exports compatible encrypted rollback',async()=>{
 const source=await encryptWorkspace(fixture,password),store=backend();
 await rehearseLegacyMigration(source,password,store);
 const session=await openJournalWorkspace(store,password,{memoryGiB:2,logicalProcessors:2});
 assert.deepEqual(session.initial,fixture);
 const head=(await store.state()).head.id;
 const noChange=await session.save(structuredClone(fixture));
 assert.equal(noChange.changed,false);assert.equal(noChange.changedFields,0);assert.equal((await store.state()).head.id,head);
 const edited={...fixture,accounts:[{...fixture.accounts[0],amount:'20.00'}]};
 const result=await session.save(edited);assert.equal(result.changedFields,1);assert.equal(result.newBlocks,1);
 const rollback=await session.exportLegacy(password);
 assert.equal(rollback.version,2);assert.deepEqual(await decryptWorkspace(rollback,password),edited);
 assert.deepEqual(await decryptWorkspace(source,password),fixture);
 await assert.rejects(session.exportLegacy('wrong'));
 session.close();await assert.rejects(session.save(edited),/closed/);
});
test('workspace adapter handles unknown fields, conflict and failed-save retry without losing latest snapshot',async()=>{
 const source=await encryptWorkspace(fixture,password),store=backend();
 await rehearseLegacyMigration(source,password,store);
 const a=await openJournalWorkspace(store,password),b=await openJournalWorkspace(store,password);
 const next={...fixture,newFeature:{v:1}};
 delete next.unknownFutureField;
 store.fail=true;await assert.rejects(a.save(next),/injected/);
 store.fail=false;const result=await a.save(next);assert.equal(result.changedFields,2);
 await assert.rejects(b.save(fixture),/another session/);
 await assert.rejects(b.exportLegacy(password),/another session/);
 const reopened=await openJournalWorkspace(store,password);assert.deepEqual(reopened.initial,next);
 a.close();b.close();reopened.close();
});
