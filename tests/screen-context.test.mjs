import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {captureScreenFrame,screenTextFromResults,reviewedScreenDraft} from '../artifacts/market-compass/src/lib/screenContext.mjs';

function fixture({current=true,fail=false}={}){
  let stopped=0,paused=0,drawn=0,options;
  const stream={getTracks:()=>[{stop:()=>stopped++}]};
  const video={videoWidth:3840,videoHeight:2160,srcObject:null,play:async()=>{if(fail)throw Error('play failed');},pause:()=>paused++};
  const canvas={width:0,height:0,getContext:()=>({drawImage:()=>drawn++})};
  const request=async constraints=>{options=constraints;return stream;};
  return {options:{request,createVideo:()=>video,createCanvas:()=>canvas,isCurrent:()=>current},
    result:()=>({stopped,paused,drawn,options,video,canvas})};
}

test('captures one bounded frame without audio and immediately stops sharing',async()=>{
  const f=fixture();
  const canvas=await captureScreenFrame(f.options);
  const r=f.result();
  assert.deepEqual(r.options,{video:true,audio:false});
  assert.equal(r.stopped,1);assert.equal(r.paused,1);assert.equal(r.drawn,1);
  assert.equal(r.video.srcObject,null);
  assert.equal(canvas.width,1280);assert.equal(canvas.height,720);
});

test('stops sharing on failure or cancelled selection',async()=>{
  for(const opts of [{fail:true},{current:false}]){
    const f=fixture(opts);
    await assert.rejects(captureScreenFrame(f.options));
    assert.equal(f.result().stopped,1);
    assert.equal(f.result().drawn,0);
  }
});

test('recognized text is bounded and requires explicit review within the draft budget',()=>{
  assert.equal(screenTextFromResults([{rawValue:'  Example\u0000 text  '},{rawValue:42}]),'Example text');
  assert.equal(screenTextFromResults([{rawValue:'x'.repeat(1000)}]).length,450);
  assert.equal(screenTextFromResults(null),'');
  assert.equal(reviewedScreenDraft('',500),'');
  assert.equal(reviewedScreenDraft('private',5),'');
  assert.equal(reviewedScreenDraft('  reviewed  ',500),'Screen context (reviewed): reviewed');
});

test('screen preview has no persistence or network submission path',async()=>{
  const ui=await readFile(new URL('../artifacts/market-compass/src/components/ScreenContext.tsx',import.meta.url),'utf8');
  const helper=await readFile(new URL('../artifacts/market-compass/src/lib/screenContext.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(ui+helper,/\bfetch\s*\(|localStorage|indexedDB|XMLHttpRequest|sendBeacon/);
  assert.match(ui,/Add reviewed text to draft/);
  assert.match(ui,/onClick=\{extract\}/);
});
