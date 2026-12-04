import test from 'node:test';import assert from 'node:assert/strict';
import {sealDesktopOcrReview,openDesktopOcrReview} from '../artifacts/market-compass/src/lib/ocrReviewTransfer.ts';
import {importFinanceBatch} from '../artifacts/market-compass/src/lib/batchFinanceImport.ts';
import {validateLocalFinanceDocument} from '../artifacts/market-compass/src/lib/localFinanceDocs.ts';
const password='synthetic-review-password',review={ok:true,needsReview:true,committed:false,pages:[{page:1,source:'local-windows-ocr',needsReview:true,text:'Insurance R 123.45'}]};
test('encrypted desktop OCR transfer restores privately as a review draft',async()=>{
 const bundle=await sealDesktopOcrReview(review,password);
 assert.ok(!JSON.stringify(bundle).includes('123.45'));
 assert.equal(await openDesktopOcrReview(JSON.stringify(bundle),password),review.pages[0].text);
 const file=new File([JSON.stringify(bundle)],'review.json',{type:'application/json'});
 const r=await importFinanceBatch([file],{existing:[],label:'Synthetic scan',password});
 assert.equal(r.drafts.length,1);assert.equal(r.drafts[0].extraction,'desktop-ocr-review');assert.equal(r.drafts[0].bankVerified,false);assert.equal(r.drafts[0].complete,false);
 assert.ok(r.drafts[0].lines.some(l=>l.amount===123.45));assert.equal(validateLocalFinanceDocument(r.drafts[0]).extraction,'desktop-ocr-review');
 const wrong=await importFinanceBatch([file],{existing:[],label:'Synthetic scan',password:'wrong'});assert.equal(wrong.drafts.length,0);assert.equal(wrong.passwordRequiredCount,1);
});
test('incomplete, unapproved and malformed evidence refused',async()=>{
 await assert.rejects(sealDesktopOcrReview({...review,committed:true},password));
 await assert.rejects(sealDesktopOcrReview({...review,pages:[review.pages[0],{...review.pages[0],page:3}]},password));
 await assert.rejects(sealDesktopOcrReview({...review,pages:[{...review.pages[0],text:''}]},password));
 assert.equal(await openDesktopOcrReview('{"transactions":[]}',password),null);
});
