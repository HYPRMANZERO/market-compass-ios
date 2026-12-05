import test from 'node:test';
import assert from 'node:assert/strict';
import {pageWindow} from '../artifacts/market-compass/src/lib/pageWindow.ts';
import {openPagedCollection} from '../artifacts/market-compass/src/lib/compactVaultPagedCollection.ts';
class Backend{
 head=null;previous=null;data=new Map();reads=0;writes=0;fail=false;
 async state(){return structuredClone({head:this.head,previous:this.previous});}
 async block(id){this.reads++;return structuredClone(this.data.get(id));}
 async commit(expected,next,blocks){if((this.head?.id??null)!==expected)return false;if(this.fail)throw Error('injected write failure');const staged=new Map(this.data);for(const b of blocks){if(staged.has(b.id))throw Error('duplicate');staged.set(b.id,structuredClone(b));}this.data=staged;this.previous=this.head;this.head=structuredClone(next);this.writes=blocks.length;return true;}
 async compact(){throw Error('not used');}
}
const password='synthetic-page-password';
const validate=x=>x!==null&&typeof x==='object'&&Number.isSafeInteger(x.id)&&Number.isFinite(x.amount);
const rows=(first,n)=>Array.from({length:n},(_,i)=>({id:first+i,amount:first+i+.25}));
test('render windows cover every row exactly once and clamp on deletion',()=>{
 assert.deepEqual(pageWindow(0,9),{page:0,pages:1,start:0,end:0,total:0});
 const indices=[];for(let p=0;p<4;p++){const w=pageWindow(83,p);for(let i=w.start;i<w.end;i++)indices.push(i);}
 assert.deepEqual(indices,Array.from({length:83},(_,i)=>i));
 assert.equal(pageWindow(25,4).page,0);assert.equal(pageWindow(51,-9).page,0);
 assert.throws(()=>pageWindow(1,0,0));
});
test('encrypted paged collection opens index only, reads requested page and scans all records',async()=>{
 const b=new Backend(),j=await openPagedCollection(b,password,validate);
 await j.append(rows(0,25));await j.append(rows(25,25));await j.append(rows(50,3));j.close();
 b.reads=0;const reopened=await openPagedCollection(b,password,validate);
 assert.equal(b.reads,1);assert.deepEqual(reopened.summary(),{pages:3,records:53,maxRowsPerPage:25});
 assert.deepEqual(await reopened.loadPage(2),rows(50,3));assert.equal(b.reads,2);
 let count=0,total=0;for await(const row of reopened.scan()){count++;total+=row.amount;}
 assert.equal(count,53);assert.equal(total,rows(0,53).reduce((n,r)=>n+r.amount,0));
 await assert.rejects(reopened.loadPage(3));
 await assert.rejects(reopened.append(rows(0,26)));
 reopened.close();await assert.rejects(reopened.loadPage(0));
});
test('page changes are atomic; failed write and competing session preserve data',async()=>{
 const b=new Backend(),a=await openPagedCollection(b,password,validate);
 await a.append(rows(0,25));await a.append(rows(25,5));
 const stale=await openPagedCollection(b,password,validate);
 b.fail=true;await assert.rejects(a.replacePage(1,rows(100,2)),/injected/);
 assert.equal(a.summary().records,30);b.fail=false;
 await a.replacePage(1,rows(100,2));assert.equal(a.summary().records,27);
 assert.equal(b.writes,2);
 await assert.rejects(stale.replacePage(1,rows(200,1)),/another session/);
 const fresh=await openPagedCollection(b,password,validate);assert.deepEqual(await fresh.loadPage(0),rows(0,25));assert.deepEqual(await fresh.loadPage(1),rows(100,2));
 const c=new AbortController();c.abort();await assert.rejects(async()=>{for await(const _ of fresh.scan(c.signal)){}},{name:'AbortError'});
});
