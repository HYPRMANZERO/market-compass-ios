import test from 'node:test';
import assert from 'node:assert/strict';
import {sameDocumentEvidence,addLocalFinanceDocument} from '../artifacts/market-compass/src/lib/localFinanceDocs.ts';

const fixture=(id='12345678-1234-4234-8234-123456789abc')=>({
 id,label:'Synthetic statement',importedAt:'2026-11-28T12:00:00Z',
 format:'pdf',source:'owner-selected-iphone-file',bankVerified:false,complete:false,truncated:false,
 accountProfile:{name:'Standard Bank account',institution:'Standard Bank',category:'bank-statement',confidence:'matched-terms',facts:[]},
 lines:[{label:'Synthetic merchant',date:'2026-11-26',amount:12.50,direction:'outgoing',semanticRole:'transaction',runningBalance:100}]
});
const otherId='12345678-1234-4234-8234-123456789abd';
test('identical normalized evidence still rejects a duplicate summary',()=>{
 const a=fixture(),b=fixture(otherId);b.label='Different filename label';
 assert.equal(sameDocumentEvidence(a,b),true);
 assert.throws(()=>addLocalFinanceDocument([a],b),/duplicate/);
});
test('different known issuers and running balances are not duplicate summaries',()=>{
 const a=fixture(),b=fixture(otherId);
 b.accountProfile={...b.accountProfile,name:'ABSA account',institution:'ABSA'};
 assert.equal(sameDocumentEvidence(a,b),false);
 assert.equal(addLocalFinanceDocument([a],b).length,2);
 const c=fixture(otherId);c.lines[0].runningBalance=87.50;
 assert.equal(sameDocumentEvidence(a,c),false);
 assert.equal(addLocalFinanceDocument([a],c).length,2);
});
test('different truncation, contract fields and rates remain distinct evidence',()=>{
 const a=fixture(),b=fixture(otherId);b.truncated=true;
 assert.equal(sameDocumentEvidence(a,b),false);
 const c=fixture(otherId),d=fixture(otherId);
 c.lines[0].semanticField='annual-rate';d.lines[0].semanticField='annual-rate';
 c.lines[0].ratePercent=10;d.lines[0].ratePercent=11;
 assert.equal(sameDocumentEvidence(c,d),false);
 d.lines[0].ratePercent=10;d.lines[0].semanticField='instalment';
 assert.equal(sameDocumentEvidence(c,d),false);
});
