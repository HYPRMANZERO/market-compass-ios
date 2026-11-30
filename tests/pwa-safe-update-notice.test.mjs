import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const main=readFileSync(new URL('../artifacts/market-compass/src/main.tsx',import.meta.url),'utf8');
const notice=readFileSync(new URL('../artifacts/market-compass/src/components/PwaUpdateNotice.tsx',import.meta.url),'utf8');
const assistant=readFileSync(new URL('../artifacts/market-compass/src/components/VoiceAssistant.tsx',import.meta.url),'utf8');
test('update tracker lives inside the shared vault-aware application',()=>{
 const app=readFileSync(new URL('../artifacts/market-compass/src/App.tsx',import.meta.url),'utf8');
 assert.match(app,/<PwaUpdateNotice locked=\{!vault.initializing\}/);
 assert.match(app,/<PwaUpdateNotice locked=\{false\}/);
 assert.match(main,/<ErrorBoundary>/);assert.match(main,/<App \/>/);
 assert.match(notice,/controllerchange/);assert.match(notice,/data.build!==pageBuild\(\)/);
});
test('reload is locked-session gated, owner initiated and deferrable',()=>{
 assert.match(notice,/!gate.current.locked\|\|!gate.current.canApply\(\)/);
 assert.match(notice,/MC_UPDATE_APPLY/);assert.match(notice,/Continue without updating/);
 assert.match(notice,/activeTarget.current/);assert.match(notice,/Save your work, export a backup and lock/);
 assert.doesNotMatch(notice,/indexedDB\.|localStorage\.|caches\.delete|\.clear\(/);
 assert.doesNotMatch(main,/window\.location\.reload\(\)/);
});
test('device shell checks are foreground throttled, without background polling',()=>{
 assert.match(notice,/shouldCheckPwaOnResume/);assert.match(notice,/getRegistration\(import.meta.env.BASE_URL\)/);
 assert.match(notice,/registration.current.update\(\)/);
 for(const event of ['pageshow','visibilitychange','online']){
  assert.ok(notice.includes("addEventListener('"+event+"',check)"));
  assert.ok(notice.includes("removeEventListener('"+event+"',check)"));
 }
 assert.doesNotMatch(notice,/setInterval\(|fetch\(|caches\.delete|localStorage\.|indexedDB\./);
});
test('browser release gate verifies decrypted backup contents instead of comparing randomized ciphertext',()=>{
  const gate=readFileSync(new URL('../scripts/browser-release-gate.mjs',import.meta.url),'utf8');
  assert.match(gate,/await crypto\.subtle\.decrypt/);
  assert.match(gate,/assert\.deepEqual\(verified\.after,verified\.before/);
  assert.doesNotMatch(gate,/assert\.equal\(restored\.ciphertext,backup\.ciphertext/);
});
test('query placeholder respects Personal and Finance use cases',()=>{
  assert.match(assistant,/placeholder=\{financeEdition\s*\?/);
  assert.match(assistant,/Ask Compass about finances/);
  assert.match(assistant,/Message Compass/);
});
