import test from 'node:test';
import assert from 'node:assert/strict';
import { acquisitionDateFromCsv, inventorySuppliers } from '../src/services/inventoryProcurement.mjs';

test('Inventory only accepts known Procurement suppliers and disambiguates duplicate names by ID', () => {
  const directory = inventorySuppliers([
    { id:'A1', supplierName:'West Motors', country:'India' },
    { id:'A2', supplierName:'West Motors', country:'Japan' },
    { id:'A3', supplierName:'Blue Motors' },
  ]);
  assert.equal(directory.options[0].id, 'A3');
  assert.equal(directory.fromCsv('  blue motors ', 2), 'A3');
  assert.equal(directory.fromCsv('A1', 3), 'A1');
  assert.equal(directory.fromCsv('', 4), '');
  assert.throws(() => directory.fromCsv('West Motors', 5), /Row 5/);
  assert.throws(() => directory.fromCsv('Unknown', 6), /Row 6/);
  assert.notEqual(directory.display('A1'), directory.display('A2'));
  assert.equal(directory.display('A3'), 'Blue Motors');
  assert.equal(directory.display('missing'), 'Supplier unavailable');
});

test('Acquisition date accepts an optional calendar date without time conversion', () => {
  assert.equal(acquisitionDateFromCsv('', 2), '');
  assert.equal(acquisitionDateFromCsv('2024-02-29', 2), '2024-02-29');
  for (const date of ['2025-02-29', '2026-02-30', '2025-15-04', '12/05/26']) {
    assert.throws(() => acquisitionDateFromCsv(date, 3), /Row 3/);
  }
});
