import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateVehicleDuty, hsCandidate, portCountdown, vehicleAge, vehicleChecks } from '../src/services/vehicleImports.mjs';

test('passenger vehicle HS ranges distinguish petrol, diesel, plug-ins and EV', () => {
  const input = { market: 'IN', assembly: 'CBU', fuel: 'Petrol' };
  assert.equal(hsCandidate({ ...input, cc: '1000' }).hs, '870321');
  assert.equal(hsCandidate({ ...input, cc: '1500' }).hs, '870322');
  assert.equal(hsCandidate({ ...input, cc: '3000' }).hs, '870323');
  assert.deepEqual(hsCandidate({ ...input, cc: '3001' }), { hs: '870324', nationalCandidate: '87032491' });
  assert.equal(hsCandidate({ ...input, fuel: 'Diesel', cc: '2501' }).hs, '870333');
  assert.equal(hsCandidate({ ...input, fuel: 'Diesel plug-in hybrid' }).hs, '870370');
  assert.equal(hsCandidate({ ...input, fuel: 'EV' }).hs, '870380');
  assert.equal(hsCandidate({ ...input, assembly: 'CKD', cc: '3500' }), null);
});

test('India worksheet compounds confirmed bases without applying cess on IGST', () => {
  const input = { india: true, confirmed: true, cost: '10000', insurance: '100', freight: '900',
    bcd: '20', sws: '10', tax: '18', cess: '1', otherCash: '200' };
  assert.deepEqual(calculateVehicleDuty(input), {
    cif: 1100000, assessable: 1100000, bcd: 220000, sws: 22000, taxBase: 1342000, tax: 241560, cess: 13420, landed: 1616980,
  });
  assert.equal(calculateVehicleDuty({ ...input, confirmed: false }), null);
  assert.equal(calculateVehicleDuty({ ...input, india: false }), null);
  assert.equal(calculateVehicleDuty({ ...input, india: false, taxBase: '12000' }).tax, 216000);
});

test('age and port deadlines use calendar dates and stop at gate-out', () => {
  assert.equal(vehicleAge('2023-12-19', '2026-12-18'), 2);
  assert.equal(vehicleAge('2023-12-19', '2026-12-19'), 3);
  assert.equal(vehicleAge('2026-02-30', '2027-01-01'), null);
  assert.deepEqual(portCountdown('2026-12-20', '2026-12-18', ''), { days: 2, closed: false });
  assert.deepEqual(portCountdown('2026-12-20', '2026-12-25', '2026-12-21'), { days: -1, closed: true });
  assert.ok(vehicleChecks('US').some(([key]) => key === 'epa'));
});
