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

function checkedDate(value, message) {
  const text = value.trim();
  if (!text) return '';
  const date = new Date(text + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== text) {
    throw Error(message);
  }
  return text;
}

export function acquisitionDateFromCsv(value, row) {
  return checkedDate(value, 'Row ' + row + ' needs a valid acquisition date in YYYY-MM-DD format.');
}

export const isVehiclePurchase = request => (request.itemType || 'Vehicle').trim().toLowerCase() === 'vehicle';
export const hasArrived = request => ['Arrived','Received','Added To Inventory'].includes(request.status);
export const isIncoming = request => !hasArrived(request) && !request.inventoryIds?.length && request.status !== 'Cancelled';

// The first vehicle uses the ordinary form fields. Extra pairs follow receipt ID order.
export function vehicleIdentifiers(request, index) {
  const unit = index === 0 ? request : request.additionalUnits?.[index - 1];
  return {vin:unit?.vin?.trim() || '', engineNumber:unit?.engineNumber?.trim() || ''};
}

export function identifiersFromCsv(vins, engines) {
  const vin = vins.split('|'), engineNumber = engines.split('|');
  const pair = i => ({vin:vin[i] || '',engineNumber:engineNumber[i] || ''});
  return {...pair(0), additionalUnits:Array.from({length:Math.max(vin.length,engineNumber.length)-1},(_,i)=>pair(i+1))};
}

export function prepareProcurement(request, previous, today) {
  const ordered = request.status === 'Ordered' && previous?.status !== 'Ordered';
  const orderDate = checkedDate(request.orderDate || previous?.orderDate || (ordered ? today : ''),
    'Enter a valid order date in YYYY-MM-DD format.');
  if (!isVehiclePurchase(request)) return {...request,orderDate};
  const qty = Number(request.quantity);
  if (!Number.isSafeInteger(qty) || qty < 1) throw Error('Enter a positive whole number of vehicles.');
  const actualDeliveryDate = checkedDate(request.actualDeliveryDate || (hasArrived(request) ? previous?.actualDeliveryDate || today : ''),
    'Enter a valid delivery date in YYYY-MM-DD format.');
  if (orderDate && actualDeliveryDate && actualDeliveryDate < orderDate) {
    throw Error('Actual delivery cannot be earlier than the order date.');
  }
  const modelYear = request.modelYear ? Number(request.modelYear) : '';
  if (modelYear !== '' && (!Number.isInteger(modelYear) || modelYear < 1900 || modelYear > 2100)) {
    throw Error('Enter a model year between 1900 and 2100.');
  }
  const vins = new Set(), engines = new Set();
  const pairs = Array.from({length:1 + (request.additionalUnits?.length || 0)}, (_,i) => {
    const unit = vehicleIdentifiers(request,i);
    if (i >= qty && (unit.vin || unit.engineNumber)) {
      throw Error('Vehicle ' + (i+1) + ' has identifiers. Clear them or increase the quantity.');
    }
    for (const [value,seen,label] of [[unit.vin,vins,'VIN / chassis number'],[unit.engineNumber,engines,'engine number']]) {
      if (!value) continue;
      const key = value.toUpperCase();
      if (seen.has(key)) throw Error('Vehicle ' + (i+1) + ' has a duplicate ' + label + ' in this request.');
      seen.add(key);
    }
    return unit;
  });
  return {...request,orderDate,actualDeliveryDate,modelYear, ...pairs[0],additionalUnits:pairs.slice(1,qty)};
}

function stockDetails(request,index) {
  return {
    brand:request.vehicleBrand, model:request.vehicleModel, variant:request.variant || '',
    category:request.category?.trim() || 'Procured Vehicle', color:request.color || '',
    modelYear:request.modelYear || '', ...vehicleIdentifiers(request,index),
    acquisitionDate:request.orderDate || '', arrivalDate:request.actualDeliveryDate || '',
    deliveryDate:request.actualDeliveryDate || '',
  };
}

// Mirror receive_procurement for offline guests. A receipt belongs to the request,
// even if its stock is later sold, moved or deleted.
export function guestReceipt(input, previous, vehicles, today) {
  const request = prepareProcurement(input, previous, today);
  if (!isVehiclePurchase(request) || !hasArrived(request)) return {request, added:[]};
  const qty = Number(request.quantity);
  const prior = previous?.inventoryIds?.length ? previous.inventoryIds : (previous && vehicles
    .filter(row => row.linkedProcurementId === previous.procurementId).map(row => row.id));
  if (prior?.length) {
    // Apply only explicit corrections. Stock may have been edited independently.
    const positions = new Map(prior.map((id,index) => [id,index]));
    const updated = vehicles.map(row => {
      if (!positions.has(row.id) || row.linkedProcurementId !== request.procurementId) return row;
      const index = positions.get(row.id);
      const before = stockDetails(previous,index), after = stockDetails(request,index);
      const changes = Object.entries(after).filter(([key,value]) => before[key] !== value);
      return changes.length ? {...row,...Object.fromEntries(changes)} : row;
    });
    return {request:{...request,inventoryIds:prior},added:[],updated};
  }
  const prefix = prefixes.id + '-';
  const first = BigInt(nextDisplayId(vehicles,'id').slice(prefix.length));
  const price = Number(request.unitBuyPrice) || Number(request.estimatedPurchaseCost) || 0;
  const added = Array.from({length:qty},(_,i) => ({
    id:prefix + String(first + BigInt(i)).padStart(4,'0'),
    ...stockDetails(request,i), quantity:1,
    purchasePrice:price, sellingPrice:price, status:'Available', lifecycleStatus:'In Inventory',
    supplierId:request.supplierId || '', linkedProcurementId:request.procurementId,
    locationName:'', department:'Inventory',
  }));
  return {request:{...request, inventoryIds:added.map(row => row.id)}, added};
}
