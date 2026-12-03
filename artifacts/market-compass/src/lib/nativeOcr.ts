/** Optional local native OCR. No remote service, CDN, or browser-side upload.
 * In a normal PWA, the native bridge is absent and text-only behavior remains.
 */
type NativeInvoke=(command:string,args:Record<string,unknown>)=>Promise<unknown>;
function invoke():NativeInvoke|undefined{
 if(typeof window==='undefined')return undefined;
 const bridge=(window as Window&{__TAURI__?:{core?:{invoke?:NativeInvoke}}}).__TAURI__?.core;
 return typeof bridge?.invoke==='function'?bridge.invoke.bind(bridge):undefined;
}
export function hasNativeOcr(){return !!invoke();}
export async function recognizeNativePng(png:Blob,signal?:AbortSignal){
 const call=invoke();if(!call)throw Error('Local OCR is not installed.');
 signal?.throwIfAborted();
 if(png.type!=='image/png'||png.size===0||png.size>2*1024*1024)throw Error('Local OCR image exceeds its memory budget.');
 const bytes=new Uint8Array(await png.arrayBuffer());let raw='';
 try{
  for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  signal?.throwIfAborted();
  const result=await call('recognize_pdf_page',{imageBase64:btoa(raw)});
  signal?.throwIfAborted();
  if(typeof result!=='string'||!result.trim()||result.length>256*1024)throw Error('Local OCR returned invalid text.');
  return result.trim();
 }finally{bytes.fill(0);raw='';}
}
