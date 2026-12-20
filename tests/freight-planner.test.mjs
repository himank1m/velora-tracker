import assert from 'node:assert/strict';
import test from 'node:test';
import { newFreightPlan, newFreightQuote, packageVolume, rankFreight } from '../src/services/freightPlanner.mjs';

const plan = { ...newFreightPlan('USD'), origin: 'Origin port', destination: 'Destination port', date: '2026-12-18', quantity: '2' };
const quote = (mode, patch = {}) => ({ ...newFreightQuote('USD', mode), carrier: mode, rate: '100', days: '10', scope: 'Demo quote',
  validUntil: '2026-12-25', confirmed: true, ...patch });

test('compares all-in totals and separates price from best fit', () => {
  const a = quote('roro', { days: '20', fees: { ...newFreightQuote('USD').fees, handling: '10' } });
  const b = quote('fcl', { rate: '250', days: '5' });
  const r = rankFreight({ ...plan, dayValue: '4' }, [a,b]);
  assert.equal(r.cheapest.amount, 21000);
  assert.equal(r.cheapest.quote.mode, 'roro');
  assert.equal(r.best.quote.mode, 'fcl');
  assert.equal(r.best.score, 27000);
  assert.equal(rankFreight({ ...plan, maxDays: '10' }, [a,b]).cheapest.quote.mode, 'fcl');
  assert.equal(rankFreight({ ...plan, budget: '100' }, [a,b]).cheapest, undefined);
});

test('converts currency and applies minimum base separately from fees', () => {
  const r = rankFreight(plan, [quote('roro', { currency: 'EUR', fx: '1.234567', minBase: '250' })]);
  assert.equal(r.cheapest.base, 25000);
  assert.equal(r.cheapest.amount, 30864);
});

test('calculates air and LCL billable weight from carrier factors', () => {
  assert.equal(packageVolume('2', '120', '80', '50'), '0.960');
  const r = rankFreight({ ...plan, cargo: 'Spare parts', volume: '0.960', weight: '1100' }, [quote('air'),quote('lcl')]);
  assert.equal(r.rows[0].billable, 1100);
  assert.equal(r.rows[1].billable, 1.1);
  const air = rankFreight({ ...plan, cargo: 'Spare parts', volume: '0.960', weight: '70' }, [quote('air')]);
  assert.equal(air.cheapest.billable, 160);
});

test('never recommends expired, unsuitable, or unconfirmed quotes', () => {
  const r = rankFreight(plan, [quote('tanker'),quote('roro',{validUntil:'2026-12-01'}),quote('fcl',{confirmed:false})]);
  assert.equal(r.best, undefined);
  assert.ok(r.rows.every((row) => row.issues.length));
});
