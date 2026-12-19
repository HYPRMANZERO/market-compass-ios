// One frame remains in browser memory until the owner discards it.
export async function captureScreenFrame({request,createVideo,createCanvas,isCurrent}) {
  const stream=await request({video:true,audio:false});
  let video,timeout;
  try {
    if(!isCurrent())throw Error('Selection cancelled');
    video=createVideo();
    video.muted=true;
    video.playsInline=true;
    video.srcObject=stream;
    await Promise.race([
      video.play(),
      new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Screen frame timed out')),8000);})
    ]);
    if(!isCurrent())throw Error('Selection cancelled');
    const width=video.videoWidth,height=video.videoHeight;
    if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)throw Error('No screen frame');
    const scale=Math.min(1,1280/width,720/height);
    const canvas=createCanvas();
    canvas.width=Math.max(1,Math.floor(width*scale));
    canvas.height=Math.max(1,Math.floor(height*scale));
    const context=canvas.getContext('2d');
    if(!context)throw Error('Screen preview unavailable');
    context.drawImage(video,0,0,canvas.width,canvas.height);
    return canvas;
  } finally {
    clearTimeout(timeout);
    if(video){try{video.pause();}catch{} try{video.srcObject=null;}catch{}}
    for(const track of stream.getTracks()){try{track.stop();}catch{}}
  }
}

export function screenTextFromResults(results) {
  if(!Array.isArray(results))return '';
  return results.slice(0,100).map(item=>typeof item?.rawValue==='string'?item.rawValue.slice(0,450):'')
    .join(' ').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,450);
}

export function reviewedScreenDraft(value,remaining) {
  if(typeof value!=='string'||!Number.isFinite(remaining))return '';
  const text=value.trim().replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,450);
  const draft='Screen context (reviewed): '+text;
  return text&&draft.length<=remaining?draft:'';
}
