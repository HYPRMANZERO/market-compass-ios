/** Isolated paged collection format, not yet the production workspace schema.
 * Opens only a small encrypted index; pages are decoded on demand. Streaming
 * scans preserve full-collection accounting without retaining every row.
 */
import {openCompactJournal,type JournalBackend} from './compactVaultJournal.ts';
const INDEX='collection-index',MAX_PAGES=200,ROWS=25,MAX_PAGE_BYTES=128*1024;
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
type Index={version:1;counts:number[]};
type Journal=Awaited<ReturnType<typeof openCompactJournal>>;
const pageName=(n:number)=>'page.'+String(n).padStart(4,'0');
const invalid=():never=>{throw Error('Invalid paged collection. Preserve the original vault.');};
const validCount=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=1&&n<=ROWS;
function encode(data:unknown,limit=MAX_PAGE_BYTES){
 const json=JSON.stringify(data);if(json===undefined)return invalid();
 const bytes=enc.encode(json);if(bytes.length>limit)return invalid();
 return new Blob([bytes]);
}
async function decode(j:Journal,name:string,limit:number){
 const entry=j.list().find(x=>x.name===name);
 if(!entry||entry.length>limit)return invalid();
 const result=new Uint8Array(entry.length);let offset=0;
 for await(const chunk of j.blocks(name)){if(chunk.length>result.length-offset)return invalid();result.set(chunk,offset);offset+=chunk.length;}
 if(offset!==result.length)return invalid();
 try{return JSON.parse(dec.decode(result)) as unknown;}catch{return invalid();}
}
function validateIndex(x:unknown):Index{
 if(!x||typeof x!=='object'||Array.isArray(x))return invalid();
 const v=x as Index;
 if(Object.keys(v).sort().join(',')!=='counts,version'||v.version!==1||!Array.isArray(v.counts)||v.counts.length>MAX_PAGES||!v.counts.every(validCount))return invalid();
 return v;
}
export async function openPagedCollection<T>(backend:JournalBackend,password:string,validate:(value:unknown)=>value is T){
 const j=await openCompactJournal(backend,password);let busy=false,closed=false;
 const check=()=>{if(closed)throw Error('Collection session closed.');};
 try{
  let index:Index;
  const entries=j.list();
  if(!entries.length){
   if((await backend.state()).head)throw Error('Not an initialized paged collection.');
   index={version:1,counts:[]};await j.update(new Map([[INDEX,encode(index,4096)]]));
  }else index=validateIndex(await decode(j,INDEX,4096));
  const expected=new Set([INDEX,...index.counts.map((_,i)=>pageName(i))]);
  const stored=j.list();if(stored.length!==expected.size||stored.some(x=>!expected.has(x.name)))return invalid();
  const pageOK=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<index.counts.length;
  function checkRows(rows:unknown):T[]{
   if(!Array.isArray(rows)||!validCount(rows.length)||!rows.every(validate))return invalid();
   return rows;
  }
  async function loadPage(n:number){
   check();if(!pageOK(n))return invalid();
   const expectedCount=index.counts[n],rows=checkRows(await decode(j,pageName(n),MAX_PAGE_BYTES));
   if(rows.length!==expectedCount)return invalid();
   check();return rows;
  }
  async function change(n:number,rows:readonly T[],append:boolean){
   check();if(busy)throw Error('Collection update already in progress.');busy=true;
   try{
    if(append?n!==index.counts.length||n>=MAX_PAGES:!pageOK(n))return invalid();
    const data=checkRows(rows),counts=index.counts.slice();counts[n]=data.length;
    const next=validateIndex({version:1,counts});
    const result=await j.update(new Map([[INDEX,encode(next,4096)],[pageName(n),encode(data)]]));
    check();index=next;return result;
   }finally{busy=false;}
  }
  async function* scan(signal?:AbortSignal){
   check();if(busy)throw Error('Collection update already in progress.');busy=true;
   try{for(let n=0;n<index.counts.length;n++){if(signal?.aborted)throw new DOMException('Scan cancelled.','AbortError');const rows=await loadPage(n);for(const row of rows){check();if(signal?.aborted)throw new DOMException('Scan cancelled.','AbortError');yield row;}}}
   finally{busy=false;}
  }
  return {summary:()=>{check();return {pages:index.counts.length,records:index.counts.reduce((a,b)=>a+b,0),maxRowsPerPage:ROWS};},loadPage,append:(rows:readonly T[])=>change(index.counts.length,rows,true),replacePage:(n:number,rows:readonly T[])=>change(n,rows,false),scan,setResourceHints:j.setResourceHints,close:()=>{closed=true;j.close();}};
 }catch(e){j.close();throw e;}
}
