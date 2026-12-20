import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateScenario, marketForCountry, newScenario, standardRate, stressTest } from '../src/services/taxWorkbench.mjs';

function estimate(market, overrides = {}) {
  return calculateScenario({ ...newScenario(market), date: '2026-12-18', price: '1000', cost: '600', rate: '18', ...overrides });
}

test('India allocates GST without losing a cent and handles included tax', () => {
  const calc = estimate('IN', { supply: 'local', pricing: 'inclusive', price: '1180' });
  assert.deepEqual(calc.lines.map(({ label, tax }) => [label, tax]), [['CGST', 9000], ['SGST / UTGST', 9000]]);
  assert.equal(calc.customerTotal, 118000);
  assert.equal(calc.netSale, 100000);
  const tiny = estimate('IN', { supply: 'local', price: '0.04' });
  assert.equal(tiny.lines.reduce((sum, line) => sum + line.tax, 0), tiny.outputTax);
});

test('US requires both explicit rates and does not infer recoverable sales tax', () => {
  assert.ok(estimate('US').errors.localRate);
  const calc = estimate('US', { rate: '6.25', localRate: '2', purchaseTax: '25', credit: '25' });
  assert.deepEqual(calc.lines.map(({ tax }) => tax), [6250, 2000]);
  assert.equal(calc.customerTotal, 108250);
  assert.equal(calc.credit, 0);
  assert.equal(calc.contribution, 37500);
});

test('UK and UAE standard references; Russia standard reference is effective-dated', () => {
  assert.equal(estimate('GB', { treatment: 'standard' }).outputTax, 20000);
  assert.equal(estimate('AE', { treatment: 'standard' }).outputTax, 5000);
  assert.equal(estimate('RU', { treatment: 'standard' }).outputTax, 22000);
  assert.equal(standardRate({ market: 'RU', date: '2025-12-31' }), '');
  assert.ok(estimate('RU', { treatment: 'standard', date: '2025-12-31' }).errors.rate);
});

test('Brazil requires confirmed amounts and does not project a tax-inclusive target', () => {
  assert.ok(estimate('BR').errors.confirmed);
  const amounts = { ...newScenario('BR').amounts, icms: '112.51', cbs: '10.04' };
  const calc = estimate('BR', { pricing: 'inclusive', amounts, confirmed: true });
  assert.equal(calc.outputTax, 12255);
  assert.equal(calc.netSale, 87745);
  assert.equal(calc.targetTotal, null);
  assert.ok(estimate('BR', { price: '100', pricing: 'inclusive', amounts, confirmed: true }).errors.price);
});

test('cash, tax credit and margin math use separate amounts', () => {
  const calc = estimate('GB', { treatment: 'standard', price: '1000', cost: '675', purchaseTax: '35', credit: '30', margin: '20' });
  assert.equal(calc.cashOutlay, 71000);
  assert.equal(calc.netTax, 17000);
  assert.equal(calc.contribution, 32000);
  assert.equal(calc.margin, 32);
  assert.equal(calc.targetNet, 85000);
  assert.equal(calc.targetTotal, 102000);
  assert.equal(estimate('GB', { price: '0' }).margin, null);
  assert.equal(estimate('GB', { rate: '0', purchaseTax: '35', credit: '30' }).netTax, -3000);
});

test('rejects invalid inputs, including ambiguous missing rates, and rounds targets upward', () => {
  const errors = estimate('IN', { price: '1.001', cost: '-1', purchaseTax: '20', credit: '21', margin: '100', rate: '', date: '2026-02-30' }).errors;
  assert.deepEqual(Object.keys(errors).sort(), ['cost', 'credit', 'date', 'margin', 'price', 'rate']);
  assert.equal(estimate('IN', { cost: '0.01', margin: '1' }).targetNet, 2);
  assert.equal(marketForCountry('United States of America'), 'US');
});

test('stress cases adjust only price and direct cost and respect the exact target', () => {
  const input = { ...newScenario('GB'), price: '1000', cost: '800', rate: '20', margin: '20' };
  const grid = stressTest(input, 10);
  assert.equal(grid.length, 3);
  assert.equal(grid[0].cases[2].meetsTarget, false);
  assert.equal(grid[1].cases[1].meetsTarget, true);
  assert.equal(grid[2].cases[0].result.outputTax, 22000);
  assert.equal(grid[2].cases[0].assumptions.cost, '720.00');
  assert.equal(grid[2].cases[0].assumptions.rate, '20');
  assert.deepEqual(stressTest({ ...input, market: 'BR' }), []);
});
