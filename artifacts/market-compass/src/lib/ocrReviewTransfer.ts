import {encryptWorkspace,decryptWorkspace,validateRecord,type EncryptedRecord} from './localVault.ts';
const KIND='compass-desktop-ocr-review-v1';
const MAX_TEXT=2_000_000,MAX_PAGES=512,MAX_RECORD_BYTES=12*1024*1024;
type Page={page:number;source:'embedded-text'|'local-windows-ocr';text:string;needsReview:true};
const object=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==='object'&&!Array.isArray(v));
function checkedPages(v:unknown):Page[]{
 if(!Array.isArray(v)||v.length<1||v.length>MAX_PAGES)throw Error('Invalid OCR review page range.');
 let chars=0,hasOcr=false;
 const pages=v.map((p,i)=>{
  if(!object(p)||!Number.isSafeInteger(p.page)||Number(p.page)<1||(i>0&&Number(p.page)!==Number(v[i-1].page)+1)||!['embedded-text','local-windows-ocr'].includes(String(p.source))||p.needsReview!==true||typeof p.text!=='string'||!p.text.trim()||p.text.length>65536)throw Error('Invalid or incomplete OCR review pages.');
  chars+=p.text.length+1;if(chars>MAX_TEXT)throw Error('OCR text exceeds local review budget.');
  hasOcr||=p.source==='local-windows-ocr';
  return {page:Number(p.page),source:p.source as Page['source'],text:p.text,needsReview:true as const};
 });
 if(!hasOcr)throw Error('OCR review has no OCR pages.');
 return pages;
}
export async function sealDesktopOcrReview(review:unknown,password:string){
 if(!object(review)||review.ok!==true||review.needsReview!==true||review.committed!==false||password.length<12)throw Error('Explicit review and a transfer password of at least 12 characters are required.');
 const pages=checkedPages(review.pages);
 return {kind:KIND,record:await encryptWorkspace({kind:KIND,pages,needsReview:true,committed:false},password)};
}
export async function openDesktopOcrReview(text:string,password:string):Promise<string|null>{
 let v:unknown;try{v=JSON.parse(text);}catch{return null;}
 if(!object(v)||v.kind!==KIND)return null;
 if(Object.keys(v).sort().join(',')!=='kind,record'||!password)throw Error('Encrypted OCR review password or format invalid.');
 validateRecord(v.record);
 const record=v.record as EncryptedRecord;
 if(record.version!==2||!record.originalBytes||record.originalBytes>MAX_RECORD_BYTES)throw Error('OCR review exceeds local memory limit.');
 const payload=await decryptWorkspace<unknown>(record,password);
 if(!object(payload)||payload.kind!==KIND||payload.needsReview!==true||payload.committed!==false)throw Error('Invalid OCR review evidence.');
 return checkedPages(payload.pages).map(p=>p.text).join('\n');
}
