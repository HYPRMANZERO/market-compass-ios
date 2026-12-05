/** Synthetic release audits only; not a claim of comprehensive penetration
 * testing. No production data, vault secrets or private service is contacted.
 */
import assert from 'node:assert/strict';
import {readFile,readdir,stat} from 'node:fs/promises';
import {resolve,relative,sep,join} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(process.env.MC_PWA_OUT_DIR||'artifacts/market-compass/dist/public');
const edition=process.env.VITE_MC_EDITION||'personal';
const expected=edition==='finance'?'Compass Financial Advisor':'Compass Personal';
const html=await readFile(join(root,'index.html'),'utf8'),sw=await readFile(join(root,'sw.js'),'utf8');
const manifest=JSON.parse(await readFile(join(root,'manifest.webmanifest'),'utf8'));
assert.ok(html.includes('<title>'+expected+'</title>'));assert.equal(manifest.name,expected);
const match=sw.match(/const APP_SHELL = (\[[^\n]+\]);/);assert.ok(match,'Prepared static allowlist missing');
const list=JSON.parse(match[1]);assert.ok(Array.isArray(list)&&list.length>0&&new Set(list).size===list.length);
const digest=createHash('sha256');let bytes=0;
for(const name of list){
 assert.match(name,/^\.\/(?:index\.html|ionic-preview\.html|manifest\.webmanifest|favicon\.svg|salary-reminder\.ics|icons\/.+|assets\/.+)$/);
 assert.ok(!name.split('/').includes('..'));
 const path=resolve(root,name);assert.ok(path.startsWith(root+sep));const data=await readFile(path);assert.ok(data.length>0);
 digest.update(name+'\0');digest.update(createHash('sha256').update(data).digest());bytes+=data.length;
}
const policy=edition==='personal'?'offline-first':'network-first';
const template=await readFile(new URL('../artifacts/market-compass/public/sw.js',import.meta.url),'utf8');
digest.update(template).update(policy);
const id=digest.digest('hex').slice(0,16);assert.ok(sw.includes('mc-offline-'+id),'Offline cache does not bind release bytes');
assert.equal(sw,template.replace('__PRECACHE_JSON__',JSON.stringify(list)).replaceAll('__BUILD_ID__',id).replace('__NAVIGATION_POLICY__',policy),'Prepared worker must match release source and edition policy');
assert.ok(list.includes('./index.html')&&list.some(x=>x.endsWith('.js'))&&list.some(x=>x.endsWith('.css')));
assert.ok(list.includes('./salary-reminder.ics'));
console.log(JSON.stringify({audit:'release-integrity-and-offline-allowlist',edition,files:list.length,bytes,cacheId:id,passed:true}));
