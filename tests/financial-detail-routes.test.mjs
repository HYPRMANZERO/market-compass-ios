import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const read=p=>readFile(new URL('../artifacts/market-compass/src/'+p,import.meta.url),'utf8');
test('seven read-only reports use allowlisted real application pages, not dialogs or an alternate vault',async()=>{
 const [app,home,page]=await Promise.all([read('App.tsx'),read('components/MobileOverview.tsx'),read('components/FinancialDetailPage.tsx')]);
 for(const id of ['banks','review','pulse','repayments','evidence','market','allocation']){
  const path='/detail/'+id;
  assert.ok(page.includes("'"+path+"':{"));
  assert.ok(app.includes("detail==='"+path+"'&&"));
  assert.ok((app+home).includes('<DetailLink to="'+path+'"'));
 }
 assert.match(page,/Object.hasOwn\(detailRoutes,path\)/);
 assert.match(page,/<main className="mc-financial-page-content"/);
 assert.doesNotMatch(page,/<dialog|showModal|createPortal|localStorage|fetch\(/);
 assert.match(app,/function UnlockedRouter\(\{ vault \}/);
 assert.match(app,/const \{ data, setData \} = vault/);
 assert.match(app,/detail\?<FinancialDetailPage key=\{detail\} path=\{detail\}/);
 assert.match(app,/<\/FinancialDetailPage>:<AppShell/);
 assert.match(page,/window.history.back\(\)/);
 assert.match(page,/navigate\(meta.parent,\{replace:true\}\)/);
});
