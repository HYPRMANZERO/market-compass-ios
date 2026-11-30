import test from 'node:test';
import assert from 'node:assert/strict';
import {ledgerEndpoint,createFinanceSyncClient,prepareFinanceMutation,PERSONAL_SYNC_ORIGIN,PRIMARY_SYNC_ORIGIN,FINANCE_SYNC_ORIGIN} from '../artifacts/market-compass/src/lib/financeSyncClient.ts';
const authorityId='a'.repeat(32),credential='L'.repeat(64),createdAt='2026-11-30T08:00:00.000Z';
const change={id:'op1',createdAt,currencyBefore:'ZAR',currencyAfter:'ZAR',ledger:[{id:'row1',before:null,after:{id:'row1',date:'2026-11-26',recordedAt:createdAt,kind:'expense',category:'other',description:'Synthetic expense',paidVia:'Test',amount:10,currency:'ZAR'}}],accounts:[]};
const queue={version:1,changes:[change],needsReconciliation:false};
const prepare=()=>prepareFinanceMutation(queue,authorityId,4);
const client=fetchImpl=>createFinanceSyncClient({edition:'personal',pageOrigin:PERSONAL_SYNC_ORIGIN,credential,fetchImpl});
const response=(body,status=200)=>Response.json(body,{status});
test('only exact approved edition origins can send ledger credentials',()=>{
 assert.equal(ledgerEndpoint('personal',PERSONAL_SYNC_ORIGIN),PRIMARY_SYNC_ORIGIN+'/api/personal/ledger/sync');
 assert.equal(ledgerEndpoint('finance',FINANCE_SYNC_ORIGIN),FINANCE_SYNC_ORIGIN+'/api/ledger/sync');
 for(const origin of ['https://unknown.github.io','https://hyprslap.taila14c4b.ts.net','http://hyprmanzero.github.io',PERSONAL_SYNC_ORIGIN+'/']){
  assert.throws(()=>ledgerEndpoint('personal',origin));
 }
 assert.throws(()=>ledgerEndpoint('finance',PERSONAL_SYNC_ORIGIN));
 assert.throws(()=>createFinanceSyncClient({edition:'personal',pageOrigin:PERSONAL_SYNC_ORIGIN,credential:'short',fetchImpl:()=>{throw Error('must not send')}}));
});
test('preparation freezes exact original operation body before sending',()=>{
 const op=prepare();assert.equal(op.operationId,'op1');assert.equal(op.baseRevision,4);
 const decoded=JSON.parse(op.body);assert.deepEqual(decoded.input.change,change);
 assert.equal(prepareFinanceMutation({...queue,changes:[]},authorityId,4),null);
 assert.throws(()=>prepareFinanceMutation({...queue,needsReconciliation:true},authorityId,4));
 assert.throws(()=>prepareFinanceMutation({...queue,changes:[{...change,currencyAfter:'USD'}]},authorityId,4));
 assert.throws(()=>prepareFinanceMutation({...queue,changes:[{...change,ledger:Array(31).fill(change.ledger[0])}]},authorityId,4));
});
test('status pins server authority identity, revision and counts',async()=>{
 const c=client(async(url,opts)=>{
  assert.equal(url,PRIMARY_SYNC_ORIGIN+'/api/personal/ledger/sync');assert.equal(opts.redirect,'error');assert.equal(opts.credentials,'omit');assert.equal(opts.cache,'no-store');
  assert.equal(opts.headers.Authorization,'Bearer '+credential);assert.deepEqual(JSON.parse(opts.body),{op:'status-v2'});
  return response({ok:true,status:'ready',protocol:2,authorityId,revision:4,rowCount:7,accountCount:2});
 });
 assert.deepEqual(await c.status(),{authorityId,revision:4,rowCount:7,accountCount:2});
});
test('network failure then exact replay produces receipt without mutating journal',async()=>{
 const op=prepare(),before=JSON.stringify(queue),bodies=[];
 const c=client(async(url,opts)=>{
  bodies.push(opts.body);
  if(bodies.length===1)throw Error('simulated lost acknowledgement');
  return response({ok:true,status:'replayed',authorityId,revision:5,count:1});
 });
 await assert.rejects(c.send(op));
 const receipt=await c.send(JSON.parse(JSON.stringify(op)));
 assert.deepEqual(bodies,[op.body,op.body]);
 assert.deepEqual(receipt,{operationId:'op1',authorityId,revision:5,count:1,status:'replayed'});
 assert.equal(JSON.stringify(queue),before);
});
test('invalid acknowledgement and conflicts never count as synchronized',async()=>{
 for(const [status,body] of [[200,{ok:true,status:'committed',authorityId:'b'.repeat(32),revision:5,count:1}],[200,{ok:true,status:'committed',authorityId,revision:6,count:1}],[200,{ok:true,status:'committed',authorityId,revision:5,count:2}],[409,{ok:false,status:'revision-conflict',revision:5}],[401,{ok:false}],[503,{ok:false}]]){
  const c=client(async()=>response(body,status));
  await assert.rejects(c.send(prepare()));
 }
 const c=client(async()=>{throw Error('must not send')});
 await assert.rejects(c.send({...prepare(),operationId:'other'}),/Invalid persisted operation/);
});
test('rejects excessive and non-JSON replies; finance uses protected same origin',async()=>{
 const oversized=client(async()=>response({ok:true,extra:'x'.repeat(270000)}));
 await assert.rejects(oversized.status());
 await assert.rejects(client(async()=>new Response('<html>login</html>',{headers:{'Content-Type':'text/html'}})).status());
 const f=createFinanceSyncClient({edition:'finance',pageOrigin:FINANCE_SYNC_ORIGIN,credential,fetchImpl:async(url,opts)=>{
  assert.equal(url,FINANCE_SYNC_ORIGIN+'/api/ledger/sync');assert.equal(opts.credentials,'same-origin');
  return response({ok:true,status:'committed',authorityId,revision:5,count:1});
 }});
 assert.equal((await f.send(prepare())).status,'committed');
});
