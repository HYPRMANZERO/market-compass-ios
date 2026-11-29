import test from 'node:test';
import assert from 'node:assert/strict';
import {previewTransactionEntry} from '../artifacts/market-compass/src/lib/transactionEntryPreview.ts';
import {interpretCompassCommand} from '../artifacts/market-compass/src/lib/compassCommands.ts';
import {extractLocalFinanceDocument} from '../artifacts/market-compass/src/lib/localFinanceDocs.ts';
import {answerFromOfflineFinanceDocs} from '../artifacts/market-compass/src/lib/offlineFinanceDocs.ts';
const historical=extractLocalFinanceDocument('synthetic.csv','Date,Description,Amount\n2026-10-26,Salary,7100\n2026-10-26,Gym,-200','Synthetic salary statement',{now:new Date('2026-11-29T12:00:00Z'),id:'e5bb6756-3da9-4296-8ec7-000000000001'});
const prompt='Record this: This month (26 nov 2026):\nSal - 8200\n\nCar payment - 1800\nGym - 250\nMom and dad - 500\nTank x1 - 100\nLicense renewal - 200\nHair cut - 50\nUnknown label - 15\nTrain ticket - 20';
test('multiline transaction entry takes precedence over historical sources',()=>{
  assert.match(answerFromOfflineFinanceDocs(prompt,[historical]),/reviewed excerpts/);
  const r=interpretCompassCommand(prompt,{currency:'ZAR',accounts:[],monthlyExtra:'',draftCount:0,localFinanceDocuments:[historical]});
  assert.equal(r.source,'local-transaction-preview');
  assert.match(r.reply,/2026-11-26/);
  assert.match(r.reply,/Identified income R 8200\.00; identified outflows R 2920\.00; unclassified R 15\.00/);
  assert.match(r.reply,/not saved/);
  assert.doesNotMatch(r.reply,/reviewed excerpts|7100/);
  assert.match(r.reply,/No financial records have changed/);
});
test('old statement questions are not entry intents',()=>{
  assert.equal(previewTransactionEntry('Show my recorded bank statements'),null);
  assert.equal(previewTransactionEntry('What was my salary last month?'),null);
});
test('bad date and unsupported rows do not become recorded facts',()=>{
  const r=previewTransactionEntry('Record this: This month (31 feb 2026):\nSalary - 500.25\nMissing amount');
  assert.match(r,/Confirm the salary-cycle date/);
  assert.match(r,/R 500\.25/);
  assert.match(r,/could not be parsed/);
});
