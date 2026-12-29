import { label, pathFor } from './atlas.mjs';

const normalize = text => text.trim().toLowerCase();

export function inventoryLocations(places) {
  const byName = new Map();
  const byId = new Map();
  for (const site of Object.values(places)) {
    const key = normalize(site.name);
    // An old name alone must never pick between two different sites.
    byName.set(key, byName.has(key) ? null : site.id);
    const path = pathFor(places, site.id).map(part => part.name).join(' / ');
    byId.set(site.id, {
      id: site.id, path, stored: label(site),
      status: site.deleted ? 'Deleted' : site.status,
    });
  }
  const active = [...byId.values()].filter(site => site.status === 'Active');
  active.sort((a,b) => a.path.localeCompare(b.path) || a.id.localeCompare(b.id));

  // vehicles.location_name is text. Store the existing ATLAS "ID · Name"
  // label so renaming a site doesn't lose the link or rewrite old records.
  function resolve(value) {
    if (!value) return undefined;
    const id = /^([A-Z0-9][A-Z0-9_-]{0,63}) · /.exec(value)?.[1];
    return byId.get(id || byName.get(normalize(value)));
  }
  function display(value) {
    const site = resolve(value);
    if (!site) return value || 'Unassigned';
    return site.status === 'Active' ? site.path : site.path + ' (' + site.status + ')';
  }
  function fromCsv(value, row) {
    const text = value.trim();
    if (!text) return '';
    const site = byId.get(text.toUpperCase()) || resolve(text);
    if (site?.status !== 'Active') {
      throw Error('Row ' + row + ' needs an active ATLAS location ID or a unique location name. Check “' + text + '”.');
    }
    return site.stored;
  }
  return { active, byId, resolve, display, fromCsv };
}
