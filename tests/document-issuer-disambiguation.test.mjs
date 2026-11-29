import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyDocument,makeAccountProfile,safeAccountProfile} from '../artifacts/market-compass/src/lib/documentIntelligence.ts';

test('issuer heading beats recipient bank and misleading filename',()=>{
  const p=classifyDocument('Standard Bank Bank Statement\nOpening balance R1000\n2026-11-01 ABSA transfer R50\nClosing balance R950','FNB.pdf');
  assert.equal(p.institution,'Standard Bank');
  assert.equal(p.name,'Standard Bank account');
  assert.equal(p.category,'bank-statement');
});
test('standalone issuer heading beats later counterparty',()=>{
  assert.equal(classifyDocument('Nedbank\nStatement of account\nABSA transfer\nOpening balance').institution,'Nedbank');
});
test('conflicting headings or transaction-only multi-bank evidence abstain',()=>{
  assert.equal(classifyDocument('Standard Bank Bank Statement\nABSA Bank Statement\nOpening balance').institution,'Unidentified provider');
  assert.equal(classifyDocument('ABSA transfer\nFNB deposit\nOpening balance').institution,'Unidentified provider');
});
test('body evidence beats filename; unique filename remains a fallback',()=>{
  assert.equal(classifyDocument('Opening balance\nNedbank\nClosing balance','ABSA.pdf').institution,'Nedbank');
  assert.equal(classifyDocument('Bank statement\nOpening balance','ABSA.pdf').institution,'ABSA');
});

test('existing public payroll facts survive staging classifier reconciliation',()=>{
  const p=makeAccountProfile('Payslip\nNet pay R5000','synthetic payslip',[
    {label:'Gross pay',amount:6000,date:'2026-11-26',payrollField:'gross-pay'},
    {label:'PAYE',amount:1000,date:'2026-11-26',payrollField:'paye'},
    {label:'Net pay',amount:5000,date:'2026-11-26',payrollField:'net-pay'}]);
  assert.equal(p.category,'payslip');
  assert.deepEqual(p.facts.map(f=>f.field),['gross-pay','paye','net-pay']);
  assert.deepEqual(safeAccountProfile(p),p);
});
