// Browser candidate: never persist or speak provisional text.
export async function readAgentStream(response,{signal,onPreview=()=>{},allowPreview=false}={}){
 if(!response.ok||!response.body||response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/x-ndjson')throw Error('Invalid stream response');
 const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let buffer='',bytes=0,frames=0,started=false,preview=false,provisional='',final=null;
 const abort=()=>{void reader.cancel().catch(()=>{});};
 signal?.addEventListener('abort',abort,{once:true});
 function consume(line){
  if(!line.trim()||++frames>1800||new TextEncoder().encode(line).length>128*1024||final)throw Error('Invalid stream sequence');
  const f=JSON.parse(line);
  if(!started){
   if(f.type!=='start'||f.version!==1||f.readOnly!==true||typeof f.preview!=='boolean')throw Error('Invalid start');
   started=true;preview=f.preview&&allowPreview;return;
  }
  if(f.type==='delta'){
   if(!preview||f.provisional!==true||typeof f.text!=='string'||provisional.length+f.text.length>1600)throw Error('Invalid preview');
   provisional+=f.text;onPreview(provisional);return;
  }
  if(f.type==='error')throw Error('Private response did not complete');
  const v=f.result;
  if(f.type!=='final'||!v||v.ok!==true||v.readOnly!==true||v.approvalExecutionEnabled!==false||v.workspaceWritten!==false||v.paymentsInitiated!==false||v.tradesExecuted!==false||v.answerSource!=='private-desktop-model'||typeof v.answer!=='string'||!v.answer.trim()||v.answer.length>1600||!Array.isArray(v.trace)||!Number.isInteger(v.steps)||v.steps!==v.trace.length||v.steps<0||!Number.isInteger(v.maxSteps)||v.maxSteps<1||v.maxSteps>16||v.steps>v.maxSteps||v.trace.some(t=>t?.effect!=='read'))throw Error('Invalid final result');
  final=v;
 }
 try{
  while(true){
   signal?.throwIfAborted();
   const {done,value}=await reader.read();
   signal?.throwIfAborted();
   if(done)break;
   bytes+=value.byteLength;if(bytes>2*1024*1024)throw Error('Stream too large');
   buffer+=decoder.decode(value,{stream:true});
   let i;while((i=buffer.indexOf('\n'))>=0){consume(buffer.slice(0,i));buffer=buffer.slice(i+1);}
   if(buffer.length>128*1024)throw Error('Frame too large');
  }
  buffer+=decoder.decode();if(buffer.length||!final)throw Error('Incomplete response');
  onPreview('');return final;
 }catch(e){onPreview('');throw e;}
 finally{signal?.removeEventListener('abort',abort);await reader.cancel().catch(()=>{});reader.releaseLock();}
}
