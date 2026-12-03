import {useState,type ReactNode} from 'react';
import {pageWindow} from '@/lib/pageWindow';
export function PageControls({total,page,setPage,pageSize=25,label='records'}:{total:number;page:number;setPage:(n:number)=>void;pageSize?:number;label?:string}){
 const w=pageWindow(total,page,pageSize);
 if(w.pages===1)return null;
 return <nav aria-label={label+' pagination'} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
 <button type="button" disabled={w.page===0} onClick={()=>setPage(w.page-1)} className="min-h-11 rounded-lg border border-border px-3 disabled:opacity-40">Previous</button>
 <span role="status" aria-live="polite">{w.start+1}–{w.end} of {total} · {w.page+1}/{w.pages}</span>
 <button type="button" disabled={w.page+1>=w.pages} onClick={()=>setPage(w.page+1)} className="min-h-11 rounded-lg border border-border px-3 disabled:opacity-40">Next</button>
 </nav>;
}
export default function PagedRows<T>({items,render,pageSize=25,label='records'}:{items:readonly T[];render:(item:T,index:number)=>ReactNode;pageSize?:number;label?:string}){
 const [page,setPage]=useState(0);
 const w=pageWindow(items.length,page,pageSize);
 return <>{items.slice(w.start,w.end).map((item,index)=>render(item,w.start+index))}<PageControls total={items.length} page={w.page} setPage={setPage} pageSize={pageSize} label={label}/></>;
}
