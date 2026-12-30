import test from 'node:test';
import assert from 'node:assert/strict';
import {guestReceipt,isIncoming} from '../src/services/inventoryProcurement.mjs';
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
  assert.equal(unit.acquisitionDate,today);
  assert.equal(unit.purchasePrice,300);
  assert.equal(isIncoming(receipt.request),false);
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
