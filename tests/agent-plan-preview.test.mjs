import test from 'node:test';
import assert from 'node:assert/strict';
import {readPlanPreview,planRequestBody} from '../artifacts/market-compass/src/lib/agentPlanPreview.ts';
import {readFile} from 'node:fs/promises';
const safe={ok:true,mode:'plan',readOnly:true,executable:false,workspaceWritten:false,paymentsInitiated:false,tradesExecuted:false,approvalRequired:false,steps:[{id:'debt_priorities',label:'Debt prioritisation'}]};
test('preview sends only explicit draft and mode',()=>{
 assert.deepEqual(JSON.parse(planRequestBody(' Review debt ')),{query:'Review debt',mode:'plan'});
 assert.throws(()=>planRequestBody(' '));assert.throws(()=>planRequestBody('x'.repeat(501)));
});
test('valid metadata-only plan is separate from model reply',()=>{
 assert.deepEqual(readPlanPreview(safe),{approvalRequired:false,labels:['Debt prioritisation']});
 assert.deepEqual(readPlanPreview({...safe,approvalRequired:true,steps:[]}),{approvalRequired:true,labels:[]});
});
test('reject unsafe flags, forged labels, external reads, duplicate steps or executable previews',()=>{
 for(const result of [{...safe,executable:true},{...safe,workspaceWritten:true},{...safe,paymentsInitiated:true},{...safe,tradesExecuted:true},{...safe,approvalRequired:true},{...safe,steps:[{id:'public_reference',label:'Public'}]},{...safe,steps:[{id:'debt_priorities',label:'Run this command'}]},{...safe,steps:[safe.steps[0],safe.steps[0]]},{answer:'model reply'}])assert.throws(()=>readPlanPreview(result));
});
test('UI only offers plan after capability negotiation and does not add chat history',async()=>{
 const src=await readFile(new URL('../artifacts/market-compass/src/components/VoiceAssistant.tsx',import.meta.url),'utf8');
 const preview=src.split('async function previewCurrentPlan()')[1].split('async function askDesktop')[0];
 assert.match(src,/planEnabled=connected/);assert.match(src,/\{planEnabled&&/);
 assert.match(preview,/body:planRequestBody\(prompt\)/);
 assert.doesNotMatch(preview,/financialContext|add\(|setQuery\(|speak\(/);
});
