import test from 'node:test';
import assert from 'node:assert/strict';
import {guestReceipt,isIncoming,identifiersFromCsv,prepareProcurement} from '../src/services/inventoryProcurement.mjs';
import {stockUnits} from '../src/services/recordIds.mjs';

const request = {procurementId:'PRC-0002',vehicleBrand:'Mercedes-Benz',vehicleModel:'G63',
  supplierId:'supplier-5',estimatedPurchaseCost:300,quantity:1,itemType:'Vehicle',status:'Arrived'};
const today = '2026-12-30';

test('Grouped stock of 70 keeps its reservations and the arrival becomes unit 71',()=>{
  const original = Object.freeze({id:'VLM-0001',quantity:70,status:'Reserved',model:'G63'});
  const receipt = guestReceipt(request,null,[original],today);
  assert.deepEqual(receipt.request.inventoryIds,['VLM-0071']);
  assert.equal(stockUnits([original,...receipt.added]),71);
  const unit = receipt.added[0];
  assert.equal(unit.quantity,1);
  assert.equal(unit.linkedProcurementId,request.procurementId);
  assert.equal(unit.supplierId,request.supplierId);
  assert.equal(unit.acquisitionDate,'');
  assert.equal(unit.deliveryDate,today);
  assert.equal(unit.purchasePrice,300);
  assert.equal(isIncoming(receipt.request),false);
});

test('First Ordered save stamps the acquisition date and delivery follows actual arrival',()=>{
  const ordered=prepareProcurement({...request,status:'Ordered'},null,'2026-11-14');
  assert.equal(ordered.orderDate,'2026-11-14');
  assert.equal(ordered.actualDeliveryDate,'');
  const transit=prepareProcurement({...ordered,status:'In Transit'},ordered,'2026-12-10');
  const [car]=guestReceipt({...transit,status:'Arrived',expectedDeliveryDate:'2026-12-31'},transit,[],today).added;
  assert.equal(car.acquisitionDate,'2026-11-14');
  assert.equal(car.deliveryDate,today);
  assert.equal(car.arrivalDate,today);
  const backdated=guestReceipt({...request,orderDate:'2026-09-10',actualDeliveryDate:'2026-11-15'},null,[],today);
  assert.equal(backdated.added[0].acquisitionDate,'2026-09-10');
  assert.equal(backdated.added[0].deliveryDate,'2026-11-15');
});

test('Shared specifications, per-vehicle identifiers and corrections stay with the original unit',()=>{
  const batch=guestReceipt({...request,quantity:3,variant:'AMG',category:'SUV',modelYear:'2026',color:'Black',
    ...identifiersFromCsv(' CH-1 |CH-2','0001||0003')},null,[],today);
  for (const car of batch.added) {
    assert.deepEqual([car.brand,car.model,car.variant,car.category,car.modelYear,car.color],
      ['Mercedes-Benz','G63','AMG','SUV',2026,'Black']);
  }
  assert.deepEqual(batch.added.map(v=>[v.vin,v.engineNumber]),[['CH-1','0001'],['CH-2',''],['','0003']]);
  const kept={...batch.added[2],color:'Blue',status:'Reserved'};
  const corrected=guestReceipt({...batch.request,orderDate:'2026-09-10',actualDeliveryDate:'2026-12-22',
    ...identifiersFromCsv('CH-1|CH-2|CH-3','0001||0003')},batch.request,[kept,batch.added[0]],today);
  assert.equal(corrected.added.length,0);
  assert.deepEqual(corrected.updated.map(v=>[v.vin,v.status,v.color]),[['CH-3','Reserved','Blue'],['CH-1','Available','Black']]);
  assert.ok(corrected.updated.every(v=>v.acquisitionDate==='2026-09-10' && v.deliveryDate==='2026-12-22'));
});

test('Invalid dates, years and ambiguous unit identifiers are rejected before receipt',()=>{
  const receive=fields=>guestReceipt({...request,quantity:2,...fields},null,[],today);
  assert.throws(()=>receive({orderDate:'2026-02-29'}),/valid order date/);
  assert.throws(()=>receive({actualDeliveryDate:'2026-25-12'}),/valid delivery date/);
  assert.throws(()=>receive({orderDate:'2027-01-01'}),/earlier/);
  assert.throws(()=>receive({modelYear:'26'}),/model year/);
  assert.throws(()=>receive(identifiersFromCsv('ABC| abc','')), /duplicate VIN/);
  assert.throws(()=>receive(identifiersFromCsv('','0001|0001')), /duplicate engine/);
  assert.throws(()=>receive(identifiersFromCsv('A|B|C','')), /quantity/);
});

test('A batch follows the highest ID and re-saving or deleting units never duplicates stock',()=>{
  const batch=guestReceipt({...request,quantity:2,actualDeliveryDate:'2026-10-10'},null,[{id:'VLM-0999',quantity:2}],today);
  assert.deepEqual(batch.request.inventoryIds,['VLM-1000','VLM-1001']);
  assert.equal(batch.added[1].arrivalDate,'2026-10-10');
  for (const status of ['Arrived','Received','Added To Inventory']) {
    const repeat=guestReceipt({...request,status},batch.request,[],today);
    assert.equal(repeat.added.length,0);
    assert.deepEqual(repeat.request.inventoryIds,batch.request.inventoryIds);
  }
  const legacy=guestReceipt(request,{...request,inventoryIds:[]},batch.added,today);
  assert.deepEqual(legacy.request.inventoryIds,batch.request.inventoryIds);
  assert.equal(legacy.added.length,0);
});

test('Only arriving vehicles become inventory',()=>{
  for (const change of [{itemType:'Service'},{itemType:'Parts'},{status:'In Transit'},{status:'Cancelled'}]) {
    assert.equal(guestReceipt({...request,...change},null,[],today).added.length,0);
  }
  assert.throws(()=>guestReceipt({...request,quantity:0.5},null,[],today),/whole number/);
});
