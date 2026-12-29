// Procurement owns the supplier list. Vehicle records only store the supplier ID.
export function inventorySuppliers(suppliers) {
  const byId = new Map();
  const byName = new Map();
  const nameKey = name => name.trim().toLowerCase();
  for (const supplier of suppliers) {
    const key = nameKey(supplier.supplierName);
    byId.set(supplier.id, supplier);
    byName.set(key, byName.has(key) ? null : supplier);
  }
  const options = [...byId.values()].sort((a,b) => a.supplierName.localeCompare(b.supplierName));

  function display(id) {
    if (!id) return 'Unassigned';
    const supplier = byId.get(id);
    if (!supplier) return 'Supplier unavailable';
    const { supplierName, country } = supplier;
    if (byName.get(nameKey(supplierName))) return supplierName;
    return [supplierName, country, id].filter(Boolean).join(' · ');
  }

  function fromCsv(value, row) {
    const text = value.trim();
    if (!text) return '';
    const supplier = byId.get(text) || byName.get(nameKey(text));
    if (!supplier) throw Error('Row ' + row + ' needs a Procurement supplier ID or a unique supplier name.');
    return supplier.id;
  }
  return { byId, options, display, fromCsv };
}

export function acquisitionDateFromCsv(value, row) {
  const text = value.trim();
  if (!text) return '';
  const date = new Date(text + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== text) {
    throw Error('Row ' + row + ' needs a valid acquisition date in YYYY-MM-DD format.');
  }
  return text;
}
