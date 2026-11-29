// Synthetic account-history benchmark. Run with Node 22+:
// node --experimental-strip-types tests/bench-account-history.mjs
import {performance} from 'node:perf_hooks';
import {accountTransactionHistory as candidate} from '../artifacts/market-compass/src/lib/accountTransactionHistory.ts';
import assert from 'node:assert/strict';
// Frozen reference reproduces the pre-index aggregation for integer-valued fixtures.
function baseline(accounts,entries,currency){
 const known=new Set(accounts.map(a=>a.id));
 const isDated=date=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&!Number.isNaN(Date.parse(date+'T00:00:00Z'))&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date;
 const eligible=entries.filter(e=>e&&e.currency===currency&&isDated(e.date)&&Number.isFinite(e.amount)&&e.amount>0);
 const ordered=[...eligible].sort((a,b)=>b.date.localeCompare(a.date)||b.recordedAt.localeCompare(a.recordedAt));
 const groups=accounts.map(a=>{const rows=ordered.filter(e=>e.debtAccountId===a.id);return {id:a.id,name:a.name,entries:rows,inflow:rows.filter(e=>e.kind==='income').reduce((n,e)=>n+e.amount,0),outflow:rows.filter(e=>e.kind==='expense'||e.kind==='debt-payment').reduce((n,e)=>n+e.amount,0)};});
 return {groups,unlinked:ordered.filter(e=>!e.debtAccountId||!known.has(e.debtAccountId))};
}
const accounts=Array.from({length:500},(_,i)=>({id:'a'+i,name:'Synthetic '+i}));
const rows=Array.from({length:40000},(_,i)=>({id:String(i),debtAccountId:'a'+i%510,amount:i%100+1,currency:'ZAR',kind:i%7===0?'income':'expense',date:'2026-11-'+String(i%28+1).padStart(2,'0'),recordedAt:'2026-11-28T12:00:00Z'}));
assert.deepEqual(candidate(accounts,rows,'ZAR'),baseline(accounts,rows,'ZAR'));
for(const [name,fn] of [['baseline',baseline],['candidate',candidate]]){const times=[];for(let i=0;i<7;i++){const t=performance.now();fn(accounts,rows,'ZAR');times.push(performance.now()-t);}times.sort((a,b)=>a-b);console.log(JSON.stringify({name,medianMs:times[3],rows:rows.length,accounts:accounts.length}));}
