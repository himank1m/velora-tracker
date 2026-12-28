import test from 'node:test';
import assert from 'node:assert/strict';
import { project, validate, exceptions, pathFor, nextStages } from '../src/services/atlas.mjs';

const start=Date.UTC(2026,0,1), day=86400000;
const site=(id,parent='',status='Active')=>({kind:'place',id,name:id,parent,status,type:'Site',maxDays:'3'});
const base=[site('PORT'),site('YARD'),site('BAY','YARD'),site('OLD','','Archived'),
  {kind:'asset',id:'CAR',location:'PORT',name:'Sedan',vin:'VIN1',custodian:'Owner'}];
const move={kind:'move',id:'M',origin:'PORT',destination:'BAY',ids:['CAR'],status:'Requested',approval:true,reason:'Unload',eta:new Date(start+day).toISOString()};
const stage=status=>({kind:'stage',id:'M',status});
function state(...extra){
  return project([...base,...extra].map((data,i)=>({data,at:new Date(start+i*1000).toISOString(),seq:i+1,actor:'A'})));
}
test('hierarchy prevents cycles and archived destinations',()=>{
  const model=state();
  assert.deepEqual(pathFor(model.places,'BAY').map(s=>s.id),['YARD','BAY']);
  assert.throws(()=>validate(model,site('YARD','BAY'),'CEO'),/Circular/);
  assert.throws(()=>validate(model,{...move,destination:'OLD'},'CEO'),/active destination/);
  assert.throws(()=>validate(model,{...base.at(-1),id:'PC',vin:'vin1'},'CEO'),/Duplicate vin/);
});
test('only authorized transitions can advance a reserved asset',()=>{
  const model=state(move);
  assert.throws(()=>validate(model,{...move,id:'SECOND'},'CEO'),/active transfer/);
  assert.throws(()=>validate(model,stage('Approved'),'Logistics Manager'),/unauthorized/);
  assert.throws(()=>validate(model,stage('Dispatched'),'CEO'),/unauthorized/);
  assert.throws(()=>validate(model,move,'Finance Manager'),/denied/);
  assert.ok(nextStages({...move,approval:false},false).includes('Dispatched'));
  assert.equal(state(move,stage('Rejected')).assets.CAR.active,null);
});
test('receipt alone retains origin and custody until explicit completion',()=>{
  const route=[move,stage('Approved'),stage('Dispatched'),stage('Received')];
  const model=state(...route);
  assert.equal(model.assets.CAR.location,'PORT');
  assert.throws(()=>validate(model,stage('Completed'),'CEO'),/Confirm/);
  const {assets}=state(...route,{...stage('Completed'),confirmed:true},{kind:'custody',id:'CAR',name:'Sales'});
  assert.equal(assets.CAR.location,'BAY');
  assert.equal(assets.CAR.custodian,'Sales');
  assert.equal(assets.CAR.events[0].data.location,'PORT');
  assert.equal(assets.CAR.active,null);
});
test('late, dwell and verification timers have independent resolution keys',()=>{
  const now=start+31*day;
  const list=exceptions(state(move),now);
  assert.equal(list.length,3);
  const late=list.find(x=>x.title.startsWith('Overdue'));
  const closed=state(move,{kind:'resolve',id:'CAR',issue:late.key,status:'Resolved',reason:'Called'});
  assert.equal(exceptions(closed,now).filter(x=>x.status==='Open').length,2);
});
test('audit and unexpected observations never relocate assets',()=>{
  const model=state({kind:'audit',id:'A',location:'PORT'},{kind:'close',id:'A'},
    {kind:'verify',id:'CAR',location:'BAY',method:'Scan'});
  assert.deepEqual(model.audits.A.expected,['CAR']);
  assert.equal(model.issues.length,2);
  assert.equal(model.assets.CAR.observed.location,'BAY');
  assert.equal(model.assets.CAR.location,'PORT');
  assert.equal(model.assets.CAR.verified,undefined);
});

import { journeyUrl, readJourney, scannedAsset } from '../src/services/atlasLinks.mjs';

test('QR links carry only the company and asset ID and support legacy labels',()=>{
  const origin='https://workspace.example';
  const url=journeyUrl(origin,'company-a','CAR-01');
  assert.deepEqual(readJourney(new URL(url)),{company:'company-a',id:'CAR-01'});
  assert.equal(scannedAsset(url,origin,'company-a'),'CAR-01');
  assert.equal(scannedAsset(' car-01 ',origin,'company-a'),'CAR-01');
  assert.equal(scannedAsset(url,origin,'company-b'),null);
  assert.equal(scannedAsset(url,'https://other.example','company-a'),null);
  assert.equal(scannedAsset('javascript:alert(1)',origin,'company-a'),null);
  assert.equal(readJourney(new URL(origin+'/app?company=company-a&atlas=../CAR')),null);
});

test('deletion preserves history and excludes units from work until restored',()=>{
  const del={kind:'deleteAsset',id:'CAR',confirmed:true};
  const restore={kind:'restoreAsset',id:'CAR',confirmed:true};
  const location={kind:'deletePlace',id:'PORT',confirmed:true};
  assert.throws(()=>validate(state(),del,'Inventory Manager'),/Manager/);
  assert.throws(()=>validate(state(move),del,'CEO'),/movement/);
  assert.throws(()=>validate(state(),location,'CEO'),/assets/);
  assert.throws(()=>validate(state(),{...location,id:'YARD'},'CEO'),/sub-locations/);
  const model=state(del,{kind:'audit',id:'A1',location:'PORT'});
  assert.deepEqual(model.audits.A1.expected,[]);
  assert.deepEqual(exceptions(model,start+40*day),[]);
  assert.throws(()=>validate(model,move,'CEO'),/registered/);
  assert.throws(()=>validate(state(del,location),restore,'CEO'),/Restore the recorded location/);
  assert.throws(()=>validate(state(del,location),site('NEW','PORT'),'CEO'),/Restore/);
  const asset=state(del,restore).assets.CAR;
  assert.equal(asset.profile.vin,'VIN1');
  assert.equal(asset.deleted,null);
  assert.deepEqual(asset.events.map(x=>x.data.kind),['asset','deleteAsset','restoreAsset']);
});
