import test from 'node:test';
import assert from 'node:assert/strict';
import {previewTransactionEntry} from '../artifacts/market-compass/src/lib/transactionEntryPreview.ts';
import {interpretCompassCommand} from '../artifacts/market-compass/src/lib/compassCommands.ts';
const prompt='Record this: This month (26 nov 2026):\nSal - 8200\n\nCar payment - 1800\nGym - 250\nMom and dad - 500\nTank x1 - 100\nLicense renewal - 200\nHair cut - 50\nUnknown label - 15\nTrain ticket - 20';
test('multiline transaction entry takes precedence over historical sources',()=>{
  const r=interpretCompassCommand(prompt,{currency:'ZAR',accounts:[],monthlyExtra:'',draftCount:0,localFinanceDocuments:[]});
  assert.equal(r.source,'local-transaction-preview');
  assert.match(r.reply,/2026-11-26/);
  assert.match(r.reply,/Identified income R 8200\.00; identified outflows R 2920\.00; unclassified R 15\.00/);
  assert.match(r.reply,/not saved/);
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
