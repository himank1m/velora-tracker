import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlaceEvent, project } from '../src/services/atlas.mjs';
import { inventoryLocations } from '../src/services/inventoryLocations.mjs';

const place = (id, name, parent = '', status = 'Active') => ({data:{kind:'place', id, name, parent, status}});
const events = [
  place('EAST', 'East'), place('WEST', 'West'),
  place('A', 'Bay', 'EAST'), place('B', 'Bay', 'WEST'),
  place('C', 'Workshop', '', 'Inactive'), place('D', 'Old depot', '', 'Archived'),
];

test('Inventory uses only active sites and identifies nested sites by ID', () => {
  const directory = inventoryLocations(project(events).places);
  assert.deepEqual(directory.active.map(x=>x.path), ['East','East / Bay','West','West / Bay']);
  assert.equal(directory.fromCsv('west', 2), 'WEST · West');
  assert.equal(directory.fromCsv('a', 2), 'A · Bay');
  assert.equal(directory.fromCsv('', 2), '');
  for (const value of ['Workshop','D','Bay','Unknown']) {
    assert.throws(() => directory.fromCsv(value, 3), /Row 3/);
  }
  assert.equal(directory.display('Seoul HQ'), 'Seoul HQ');
  assert.equal(directory.display(''), 'Unassigned');
  assert.equal(directory.resolve('bay'), undefined);
  assert.equal(directory.resolve('east').id, 'EAST');
});

test('ATLAS edits, deletion and restoration keep the vehicle linked by its original ID', () => {
  const sites = Object.create(null);
  for (const event of events) applyPlaceEvent(sites, event);
  const stored = inventoryLocations(sites).fromCsv('B', 2);
  applyPlaceEvent(sites, place('B', 'New bay', 'EAST'));
  assert.equal(inventoryLocations(sites).display(stored), 'East / New bay');
  applyPlaceEvent(sites, {data:{kind:'deletePlace',id:'B'}});
  const deleted = inventoryLocations(sites);
  assert.equal(deleted.active.some(site=>site.id==='B'), false);
  assert.equal(deleted.display(stored), 'East / New bay (Deleted)');
  assert.throws(() => deleted.fromCsv(stored, 2));
  applyPlaceEvent(sites, {data:{kind:'restorePlace',id:'B'}});
  assert.equal(inventoryLocations(sites).fromCsv(stored, 2), 'B · New bay');
});
