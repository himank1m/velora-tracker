import { nextDisplayId, prefixes } from './recordIds.mjs';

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

export const isVehiclePurchase = request => (request.itemType || 'Vehicle').trim().toLowerCase() === 'vehicle';
export const hasArrived = request => ['Arrived','Received','Added To Inventory'].includes(request.status);
export const isIncoming = request => !hasArrived(request) && !request.inventoryIds?.length && request.status !== 'Cancelled';

// Mirror receive_procurement for offline guests. A receipt belongs to the request,
// even if its stock is later sold, moved or deleted.
export function guestReceipt(request, previous, vehicles, today) {
  if (!isVehiclePurchase(request) || !hasArrived(request)) return {request, added:[]};
  const qty = Number(request.quantity);
  if (!Number.isSafeInteger(qty) || qty < 1) throw Error('Enter a positive whole number of vehicles.');
  const date = request.actualDeliveryDate || previous?.actualDeliveryDate || today;
  const prior = previous?.inventoryIds?.length ? previous.inventoryIds : (previous && vehicles
    .filter(row => row.linkedProcurementId === previous.procurementId).map(row => row.id));
  if (prior?.length) return {request:{...request, actualDeliveryDate:date, inventoryIds:prior}, added:[]};
  const prefix = prefixes.id + '-';
  const first = BigInt(nextDisplayId(vehicles,'id').slice(prefix.length));
  const price = Number(request.unitBuyPrice) || Number(request.estimatedPurchaseCost) || 0;
  const added = Array.from({length:qty},(_,i) => ({
    id:prefix + String(first + BigInt(i)).padStart(4,'0'),
    brand:request.vehicleBrand, model:request.vehicleModel, quantity:1, category:'Procured Vehicle',
    purchasePrice:price, sellingPrice:price, status:'Available', lifecycleStatus:'In Inventory',
    supplierId:request.supplierId || '', linkedProcurementId:request.procurementId,
    acquisitionDate:date, arrivalDate:date, locationName:'', department:'Inventory',
  }));
  return {request:{...request, actualDeliveryDate:date, inventoryIds:added.map(row => row.id)}, added};
}
