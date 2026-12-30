// Only the five business-facing identifiers use these prefixes. In particular,
// an order's display number is independent of its stable database ID.
export const prefixes = Object.freeze({
  procurementId: 'PRC',
  id: 'VLM',
  shipmentId: 'SHP',
  quoteId: 'QUO',
  orderNumber: 'VLO',
});

function prefixFor(field) {
  if (!Object.hasOwn(prefixes, field)) throw Error('Unknown record ID field.');
  return prefixes[field] + '-';
}

export function prefixedId(field, value) {
  const prefix = prefixFor(field);
  const suffix = String(value ?? '').trim()
    .replace(new RegExp('^(?:' + prefixes[field] + '[-_ ]+)+', 'i'), '')
    .replace(new RegExp('^' + prefixes[field] + '(?=[0-9]|$)', 'i'), '');
  if (!suffix) return '';
  return prefix + (/^\d+$/.test(suffix) ? suffix.padStart(4,'0') : suffix);
}

export function nextDisplayId(items, field) {
  const prefix = prefixFor(field);
  // Existing stock may be grouped into rows containing many individual units.
  let highest = field === 'id' ? BigInt(stockUnits(items)) : 0n;
  for (const item of items) {
    const value = String(item[field] ?? '').trim().toUpperCase();
    // Legacy IDs, external references and UUID-based sales must not supply
    // either the prefix or the numeric sequence for the next new record.
    if (!value.startsWith(prefix)) continue;
    const suffix = value.slice(prefix.length);
    if (!/^\d+$/.test(suffix)) continue;
    const number = BigInt(suffix);
    if (number > highest) highest = number;
  }
  return prefix + String(highest + 1n).padStart(4,'0');
}

export function stockUnits(vehicles) {
  return vehicles.reduce((sum,row) => sum + Math.max(0,Math.trunc(Number(row.quantity) || 0)),0);
}

export function newDisplayId(items, field, input) {
  const value = prefixedId(field, input) || nextDisplayId(items,field);
  if (items.some(item => String(item[field] ?? '').trim().toUpperCase() === value.toUpperCase())) {
    throw Error('ID ' + value + ' already exists. Choose a different ID.');
  }
  return value;
}

export function orderByReference(orders, reference) {
  if (!reference) return undefined;
  const prefixed = prefixedId('orderNumber', reference);
  return orders.find(order => order.id === reference || order.orderNumber === reference)
    || orders.find(order => order.orderNumber === prefixed);
}

export function linkedDisplayId(records, field, reference) {
  if (!reference || records.some(row => row[field] === reference)) return reference;
  const prefixed = prefixedId(field, reference);
  return records.some(row => row[field] === prefixed) ? prefixed : reference;
}
