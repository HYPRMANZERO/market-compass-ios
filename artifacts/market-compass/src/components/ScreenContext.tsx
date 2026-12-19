import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {captureScreenFrame,reviewedScreenDraft,screenTextFromResults} from '@/lib/screenContext.mjs';

type Detector={detect:(source:HTMLCanvasElement)=>Promise<unknown>};
type DetectorConstructor=new()=>Detector;

export default function ScreenContext({disabled,remaining,append}:{
  disabled:boolean;remaining:number;append:(text:string)=>void;
}){
  const frame=useRef<HTMLCanvasElement|null>(null);
  const preview=useRef<HTMLCanvasElement>(null);
  const serial=useRef(0);
  const blocked=useRef(disabled);
  blocked.current=disabled;
  const [ready,setReady]=useState(false);
  const [pending,setPending]=useState(false);
  const [text,setText]=useState('');
  const [notice,setNotice]=useState('');
  const clear=useCallback(()=>{
    serial.current++;
    if(frame.current){frame.current.width=0;frame.current.height=0;frame.current=null;}
    setReady(false);setPending(false);setText('');setNotice('');
  },[]);
  useEffect(()=>{if(disabled)clear();},[disabled,clear]);
  useEffect(()=>()=>{serial.current++;if(frame.current){frame.current.width=0;frame.current.height=0;frame.current=null;}},[]);
  useLayoutEffect(()=>{
    if(ready&&frame.current&&preview.current){
      const dest=preview.current,source=frame.current;
      dest.width=source.width;dest.height=source.height;
      dest.getContext('2d')?.drawImage(source,0,0);
    }
  },[ready]);

  const available=typeof navigator!=='undefined'&&typeof navigator.mediaDevices?.getDisplayMedia==='function';
  const DetectorClass=(globalThis as unknown as {TextDetector?:DetectorConstructor}).TextDetector;
  async function choose(){
    if(disabled||pending||!available)return;
    clear();
    const id=++serial.current;
    setPending(true);
    try{
      const result=await captureScreenFrame({
        request:options=>navigator.mediaDevices.getDisplayMedia(options),
        createVideo:()=>document.createElement('video'),
        createCanvas:()=>document.createElement('canvas'),
        isCurrent:()=>id===serial.current&&!blocked.current
      });
      if(id!==serial.current||blocked.current){result.width=0;result.height=0;return;}
      frame.current=result;setReady(true);
    }catch{if(id===serial.current)setNotice('Screen selection closed or unavailable.');}
    finally{if(id===serial.current)setPending(false);}
  }
  async function extract(){
    if(!DetectorClass||!frame.current||blocked.current||pending)return;
    const id=++serial.current;
    setPending(true);setNotice('');
    try{
      const result=await new DetectorClass().detect(frame.current);
      if(id!==serial.current||blocked.current)return;
      const extracted=screenTextFromResults(result);
      setText(extracted);setNotice(extracted?'Review and edit the extracted text before adding it.':'No readable text found. Enter a description instead.');
    }catch{if(id===serial.current)setNotice('Text detection is unavailable. Enter a description instead.');}
    finally{if(id===serial.current)setPending(false);}
  }
  if(!available)return null;
  const draft=reviewedScreenDraft(text,remaining);
  return <section className="basis-full rounded-xl border border-border p-2" aria-label="Optional screen context">
    <button type="button" className="min-h-11 underline" disabled={disabled||pending} onClick={choose}>Choose screen for one-time review</button>
    <p className="text-xs text-muted-foreground">Choose a tab, window or screen in the browser. One frame stays in this browser until discarded. No audio or ongoing capture.</p>
    {notice&&<p role="status" className="text-xs">{notice}</p>}
    {ready&&<div className="space-y-2">
      <canvas ref={preview} role="img" aria-label="Private screen preview" className="max-h-48 max-w-full rounded-lg object-contain"/>
      <p className="text-xs text-muted-foreground">Review for passwords, account numbers and other sensitive information. Only the text you add enters the chat draft.</p>
      {DetectorClass&&<button type="button" className="min-h-11 underline" disabled={disabled||pending} onClick={extract}>Extract text on device</button>}
      <label className="block text-xs">Reviewed text or description
        <textarea className="block w-full rounded-lg border border-border bg-background p-2 text-sm" maxLength={450} value={text} disabled={disabled||pending} onChange={event=>setText(event.target.value)}/>
      </label>
      <button type="button" className="min-h-11 underline" disabled={disabled||pending||!draft} onClick={()=>{if(draft&&!blocked.current){append(draft);clear();}}}>Add reviewed text to draft</button>
      <button type="button" className="min-h-11 underline" onClick={clear}>Discard screen preview</button>
    </div>}
  </section>;
}
