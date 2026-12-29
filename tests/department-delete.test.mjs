import test from 'node:test';
import assert from 'node:assert/strict';
import { guestRegisterDelete, canClearRegister, companyRegisterDelete } from '../src/services/departmentDelete.mjs';

test('Register deletion rechecks permissions and never falls back to another company', async () => {
  const inventoryOnly = {canDeleteRecords:module => ['Inventory','Procurement'].includes(module),
    canManageFinance:()=>false,canManageHR:()=>false};
  for (const key of ['vehicles','suppliers','procurementRequests']) assert.ok(canClearRegister(inventoryOnly,key));
  for (const key of ['documents','employees','orders','quotes','financeRecords','constructor','__proto__']) {
    assert.equal(canClearRegister(inventoryOnly,key),false);
  }
  const client = {rpc:()=>assert.fail('A company is required')};
  await assert.rejects(companyRegisterDelete(client,null,'vehicles'),/Select a company/);
  await assert.rejects(companyRegisterDelete(client,'c','profiles'),/Select a company/);
});

test('A whole-list delete keeps history, writes tombstones and rejects reused previews', () => {
  const rows = {vehicles:[{id:'v1'},{id:'v2'}],suppliers:[{id:'s'}],orders:[{id:'o'}]};
  const {snapshot,count} = guestRegisterDelete(rows,'vehicles');
  assert.equal(count,2);
  assert.throws(()=>guestRegisterDelete(rows,'orders',snapshot),/changed/);
  const {next} = guestRegisterDelete(rows,'vehicles',snapshot);
  assert.deepEqual(next.vehicles,[]);
  assert.deepEqual(next.suppliers,rows.suppliers);
  assert.equal(rows.vehicles.length,2);
  assert.deepEqual(next.synchrony.filter(e=>e.kind==='vehicles').map(e=>e.data?.id || null),['v1','v2',null,null]);
  assert.throws(()=>guestRegisterDelete(next,'vehicles',snapshot),/changed/);
});

test('Guest sale locks, allocations and dependent payroll block the whole sweep', () => {
  const data = {quotes:[{quoteId:'Q'}],orders:[{id:'O'}],vehicles:[{id:'V'},{id:'W'}],employees:[{id:'E'}]};
  const preview = guestRegisterDelete(data,'vehicles');
  data.synchrony = [
    {kind:'lock',ref:'quotes:Q',data:{order:'O'}},
    {kind:'allocate',ref:'quotes:Q',data:{stock:'V',units:2,order:'O'}},
  ];
  for (const key of ['quotes','orders']) assert.throws(()=>guestRegisterDelete(data,key),/locked sale/);
  assert.throws(()=>guestRegisterDelete(data,'vehicles',preview.snapshot),/Stock committed/);
  data.synchrony.push({kind:'settle',ref:'quotes:Q',data:{stock:'V',units:2,order:'O'}});
  assert.equal(guestRegisterDelete(data,'vehicles').count,2);
  data.payrollRecords=[{employeeId:'E'}];
  assert.throws(()=>guestRegisterDelete(data,'employees'),/linked HR/);
});

test('An empty or unverified company response never claims deletion', async () => {
  const mock = data=>({rpc:async()=>({data})});
  await assert.rejects(companyRegisterDelete(mock(null),'c','orders'),/verify/);
  await assert.rejects(companyRegisterDelete(mock({deleted:0}),'c','orders','preview'),/verify/);
});
