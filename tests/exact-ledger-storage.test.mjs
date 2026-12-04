import test from 'node:test';import assert from 'node:assert/strict';
import {minorUnits,currencyScale,encodeWorkspaceMoney,decodeWorkspaceMoney} from '../artifacts/market-compass/src/lib/exactLedgerStorage.ts';
import {encryptWorkspace,decryptWorkspace} from '../artifacts/market-compass/src/lib/localVault.ts';
const fixture={accounts:[],drafts:[],queue:[],expenseEntries:[
 {id:'a',currency:'ZAR',amount:.1,remainingBalance:10.01},
 {id:'b',currency:'ZAR',amount:.2,remainingBalance:null},
 {id:'c',currency:'JPY',amount:100},
 {id:'d',currency:'UGX',amount:1500}]};
test('all supported scales and exact integer values',()=>{
 assert.equal(minorUnits(.1,'ZAR')+minorUnits(.2,'ZAR'),30);
 assert.equal(currencyScale('JPY'),0);assert.equal(currencyScale('UGX'),0);
 assert.equal(minorUnits(1.23,'USD'),123);
 for(const [v,c] of [[.001,'ZAR'],[1.1,'JPY'],[1,'BTC'],[NaN,'ZAR'],[-1,'ZAR']])assert.throws(()=>minorUnits(v,c));
});
test('lossless new metadata, unchanged source and compatible round trip',()=>{
 const before=JSON.stringify(fixture),encoded=encodeWorkspaceMoney(fixture);
 assert.equal(encoded.expenseEntries[0].amountMinor,10);
 assert.equal(encoded.expenseEntries[0].remainingBalanceMinor,1001);
 assert.equal(encoded.expenseEntries[2].currencyScale,0);
 assert.deepEqual(decodeWorkspaceMoney(encoded),fixture);
 assert.deepEqual(encodeWorkspaceMoney(encoded),encoded);
 assert.equal(JSON.stringify(fixture),before);
});
test('tampered, partially marked and fractional records cannot be saved',()=>{
 const encoded=encodeWorkspaceMoney(fixture);
 for(const r of [{...encoded.expenseEntries[0],amountMinor:11},{...encoded.expenseEntries[0],amount:1.1},{...encoded.expenseEntries[0],remainingBalanceMinor:1002},{...fixture.expenseEntries[0],moneyVersion:1}]){
  assert.throws(()=>decodeWorkspaceMoney({...fixture,expenseEntries:[r]}));
 }
 const broken={...fixture,expenseEntries:[...fixture.expenseEntries,{id:'e',currency:'ZAR',amount:.001}]};
 assert.throws(()=>encodeWorkspaceMoney(broken),/precision/);
 assert.deepEqual(decodeWorkspaceMoney(broken),broken);
});
test('encrypted serialization and wrong-password rejection',async()=>{
 const encoded=encodeWorkspaceMoney(fixture),record=await encryptWorkspace(encoded,'synthetic-test-password');
 assert.deepEqual(decodeWorkspaceMoney(await decryptWorkspace(record,'synthetic-test-password')),fixture);
 await assert.rejects(decryptWorkspace(record,'incorrect-password'));
});

test('live rows and offline batch snapshots share exact persisted representation',()=>{
 const entry=fixture.expenseEntries[0];
 const source={...fixture,financeOutbox:{version:1,needsReconciliation:false,changes:[{id:'batch',ledger:[{id:entry.id,before:null,after:{...entry}}],accounts:[]}]}};
 const encoded=encodeWorkspaceMoney(source);
 assert.equal(JSON.stringify(encoded.expenseEntries[0]),JSON.stringify(encoded.financeOutbox.changes[0].ledger[0].after));
 assert.deepEqual(decodeWorkspaceMoney(encoded),source);
 assert.deepEqual(encodeWorkspaceMoney(encoded),encoded);
 const altered={...encoded,financeOutbox:{...encoded.financeOutbox,changes:[{id:'batch',ledger:[{id:entry.id,before:null,after:{...encoded.expenseEntries[0],amountMinor:11}}],accounts:[]}]}};
 assert.throws(()=>decodeWorkspaceMoney(altered),/mismatch/);
});
