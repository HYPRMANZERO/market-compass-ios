import test from 'node:test';
import assert from 'node:assert/strict';
import {encryptWorkspace,decryptWorkspace} from '../artifacts/market-compass/src/lib/localVault.ts';
import {rehearseLegacyMigration,restoreJournalWorkspace} from '../artifacts/market-compass/src/lib/compactVaultMigration.ts';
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
