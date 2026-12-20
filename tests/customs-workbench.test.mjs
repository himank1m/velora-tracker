import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateConsignment, customsChecklist, newCargo, newCharge } from '../src/services/customsWorkbench.mjs';

const charge = (label, method, amount, base = '') => ({ label, method, amount, base });
const line = (kind, inputs = {}) => ({ ...newCargo(kind), description: kind, origin: 'Japan',
  code: '1234.56.78', quantity: '2', invoice: '1000', customsValue: '1200', reference: 'Test fixture',
  charges: [charge('Customs duty', 'customs', '10')], confirmed: true, ...inputs });
const calc = (items, costs = {}) => calculateConsignment({ market: 'GB', date: '2026-12-18', items, costs });

test('customs base is not double-counted; separate assessments and shared costs reconcile', () => {
  const result = calc([line('Vehicle', { charges: [charge('Duty', 'customs', '10'), charge('Import VAT', 'base', '20', '1320'), charge('Fee', 'fixed', '4.53')] })],
    { freight: '150', insurance: '50', clearance: '60', delivery: '40' });
  assert.deepEqual(result.errors, []);
  assert.equal(result.customsValue, 120000);
  assert.equal(result.assessments, 38853);
  assert.equal(result.landedCost, 168853);
  assert.equal(result.items[0].perUnit, 69427);
});

test('fractional fuel quantity and four-decimal charge round to currency minor units', () => {
  const fuel = line('Fuel', { quantity: '100.125', charges: [charge('Excise', 'unit', '0.1234')] });
  const result = calc([line('Spare parts'), fuel]);
  assert.deepEqual(result.errors, []);
  assert.equal(result.items[1].charges[0].amount, 1236);
  assert.equal(result.landedCost, 213236);
  assert.ok(customsChecklist([fuel]).some((entry) => entry.includes('hazardous')));
});

test('unverified inputs, missing explicit zero, invalid bases and fractional cars block a total', () => {
  assert.ok(calc([line('Vehicle', { quantity: '0.5' })]).errors.length);
  assert.ok(calc([line('Fuel', { confirmed: false })]).errors.length);
  assert.ok(calc([line('Fuel', { charges: [newCharge()] })]).errors.length);
  assert.ok(calc([line('Fuel', { charges: [charge('Excise', 'base', '5')] })]).errors.length);
  assert.equal(calc([line('Other goods', { charges: [charge('Confirmed no duty', 'fixed', '0')] })]).assessments, 0);
});
