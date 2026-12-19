import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const read=p=>readFile(new URL('../artifacts/market-compass/src/'+p,import.meta.url),'utf8');

test('financial reports are independent unlocked routes with explicit links',async()=>{
  const [app,mobile,links]=await Promise.all([read('App.tsx'),read('components/MobileOverview.tsx'),read('components/FinancialReportLink.tsx')]);
  for(const route of ['/debt-repayments','/financial-evidence','/income-allocation','/market-snapshot']){
    assert.ok(links.includes("'"+route+"'"));
    assert.ok((app+mobile).includes('to="'+route+'"'));
    assert.ok(app.includes("path==='"+route+"'"));
  }
  assert.match(app,/function UnlockedRouter/);
  assert.match(app,/backTo=\{path==='\/income-allocation'\?'\/expenses':'\/'\}/);
  assert.match(links,/<Link href=\{to\}/);
  assert.doesNotMatch(links,/dialog|fetch\(|localStorage/);
});
