import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePagesStatus,parseFinanceStatus,fetchGlobalDeployment} from '../artifacts/market-compass/src/lib/globalDeploymentStatus.ts';
const now=Date.parse('2026-11-30T16:30:00Z'),at=new Date(now).toISOString();
const pages=(patch={})=>({workflow_runs:[{head_branch:'main',head_sha:'a'.repeat(40),status:'in_progress',conclusion:null,updated_at:at,...patch}]});
test('Pages reports real main publishing workflow state; stale or wrong branch is unknown',()=>{
 assert.equal(parsePagesStatus(pages(),now).state,'running');
 assert.equal(parsePagesStatus(pages({status:'completed',conclusion:'success'}),now).state,'published');
 assert.equal(parsePagesStatus(pages({status:'completed',conclusion:'failure'}),now).state,'failed');
 assert.equal(parsePagesStatus(pages({head_branch:'feature'}),now).state,'unknown');
 assert.equal(parsePagesStatus(pages({updated_at:'2026-11-29T16:30:00Z'}),now).state,'unknown');
});
test('Finance feed rejects arbitrary fields, false publication and stale operations',()=>{
 const value={schema:'mc-finance-release-v1',state:'published',build:'b'.repeat(16),updatedAt:at};
 assert.equal(parseFinanceStatus(value,now).state,'published');
 assert.equal(parseFinanceStatus({...value,privatePath:'synthetic'},now).state,'unknown');
 assert.equal(parseFinanceStatus({...value,build:null},now).state,'unknown');
 assert.equal(parseFinanceStatus({...value,state:'running',updatedAt:'2026-11-29T16:30:00Z'},now).state,'unknown');
});
test('public tracker reads only exact Pages workflow without authentication and fails closed',async()=>{
 const result=await fetchGlobalDeployment('personal',async(url,opts)=>{
  assert.equal(url,'https://api.github.com/repos/HYPRMANZERO/market-compass-ios/actions/workflows/pages.yml/runs?branch=main&per_page=1');
  assert.equal(opts.credentials,'omit');assert.equal(opts.referrerPolicy,'no-referrer');
  assert.ok(!opts.headers.Authorization);
  return Response.json(pages());
 },now);
 assert.equal(result.state,'running');
 assert.equal((await fetchGlobalDeployment('personal',async()=>new Response('limit',{status:429}),now)).state,'unknown');
});
