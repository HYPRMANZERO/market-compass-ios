/** UI pagination never changes the source collection or its totals. */
export function pageWindow(total:number,requested:number,pageSize=25){
 if(!Number.isSafeInteger(total)||total<0||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100)throw Error('Invalid page bounds.');
 const pages=Math.max(1,Math.ceil(total/pageSize));
 const page=Math.max(0,Math.min(pages-1,Number.isSafeInteger(requested)?requested:0));
 const start=page*pageSize,end=Math.min(total,start+pageSize);
 return {page,pages,start,end,total};
}
