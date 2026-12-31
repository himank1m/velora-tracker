import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {assetPreview,assetColumns} from '../src/services/atlasImport.mjs';
import {project} from '../src/services/atlas.mjs';

const model=project([
  ...[['P','Port','Active'],['X','Depot','Active'],['Y','Depot','Active'],['Z','Office','Inactive']].map(
    ([id,name,status])=>({kind:'place',id,name,status})),
  {kind:'place',id:'OLD',name:'Old site',status:'Active'},
  {kind:'deletePlace',id:'OLD'},
  {kind:'category',id:'CAT',name:'Vehicle',fields:'Engine, Colour'},
  {kind:'asset',id:'A1',name:'Existing unit',location:'P',serial:'S1',vin:'V1'},
  {kind:'deleteAsset',id:'A1'}
].map((data,i)=>({data,actor:'test',seq:i+1,at:'2026-01-01T00:00:00Z'})));
const preview=(csv,role='Inventory Manager')=>assetPreview(csv,model,[{id:'VLM-001'}],role);
const basic='name,category,location\n';

test('ATLAS CSV supports BOM, quotes, optional columns, registered attributes and generated IDs',()=>{
  const {entries,errors}=preview('\ufeffAsset ID,Asset Name,category,location_name,inventory_id,serial_number,purchase_price,purchase_date,attribute: Engine,notes\r\n'+
    'ab-01,"Car, ""demo""",Vehicle,port,vlm-001,000005,2500.99,2024-02-29,V8,"two\nlines"\r\n,Kit,Tools,x,,,,,,');
  assert.deepEqual(errors,[]);
  assert.deepEqual(entries[0],{kind:'asset',id:'AB-01',name:'Car, "demo"',category:'Vehicle',status:'Available',location:'P',
    stock:'VLM-001',serial:'000005',price:'2500.99',purchaseDate:'2024-02-29','attribute · Engine':'V8',notes:'two\nlines'});
  assert.match(entries[1].id,/^A-/);
  assert.equal(entries[1].location,'X');
  const header=readFileSync(new URL('../docs/atlas-assets-template.csv',import.meta.url),'utf8').trim();
  assert.equal(header,assetColumns.join(','));
  const template=header+'\n'+assetColumns.map(k=>({name:'Box',category:'Tools',location:'X'})[k]||'').join(',');
  assert.deepEqual(preview(template).errors,[]);
  const report=preview('Id,Name,Category,Location,Since,Status,Custodian\nPC,Laptop,IT,P,2022-01-01,In service,Lee');
  assert.equal(report.entries[0].since,undefined);
  assert.equal(report.entries[0].custodian,'Lee');
});

test('ATLAS rejects duplicate identities in the file and retained history',()=>{
  const {entries,errors}=preview('id,name,category,location,vin,serial\n'+
    ['B,Car,Vehicle,P,V2,S2','b,Car,Vehicle,P,,','A1,Car,Vehicle,P,,','C,Car,Vehicle,P,v2,',
     'D,Car,Vehicle,P,,s2','E,Car,Vehicle,P,v1,','F,Car,Vehicle,P,,s1'].join('\n'));
  assert.equal(entries.length,1);
  assert.deepEqual(errors.map(e=>e.row),[3,4,5,6,7,8]);
  assert.equal(model.assets.B,undefined);
});

test('ATLAS validation rejects ambiguous, inactive, unknown and deleted places, missing and invalid fields',()=>{
  for(const place of ['Depot','Office','Unknown','OLD',''])assert.equal(preview(basic+'Unit,IT,'+place).errors.length,1);
  for(const extra of ['stock\nBAD','price\n-1','purchase_date\n2025-02-29','attribute: Colour\nblue','id\nBad id']){
    const [header,v]=extra.split('\n');
    assert.equal(preview('name,category,location,'+header+'\nUnit,IT,P,'+v).errors.length,1);
  }
  assert.match(preview(basic+'Unit,IT,P','Logistics Manager').errors[0].error,/permission/);
  assert.throws(()=>preview('name,location\nUnit,P'),/category/);
  assert.throws(()=>preview('name,location,category,location_id\nUnit,P,IT,P'),/Duplicate/);
  assert.throws(()=>preview('name,category,location,kind\nUnit,IT,P,edit'),/Unknown column/);
  assert.throws(()=>preview(basic+'"Unit"oops,IT,P'),/quotes/);
  assert.throws(()=>preview(basic+'Unit,IT'),/mismatch/);
  assert.throws(()=>preview(basic+'Unit,IT,P\n'.repeat(5001)),/5000/);
});

test('ATLAS validates the whole large file against the register and earlier CSV rows',()=>{
  const header='id,name,category,location,vin,serial\n';
  const rows=Array.from({length:5000},(_,i)=>'AS-'+i+',Unit,IT,Port,VIN-'+i+',SN-'+i);
  const result=preview(header+rows.join('\n'));
  assert.deepEqual(result.errors,[]);
  assert.equal(result.entries.length,5000);
  assert.equal(result.entries.at(-1).id,'AS-4999');
  rows[500]='AS-500,Unit,IT,Port,VIN-0,SN-500';
  rows[4999]='AS-4999,Unit,IT,Port,VIN-4999,S1';
  const invalid=preview(header+rows.join('\n'));
  assert.deepEqual(invalid.errors.map(e=>e.row),[502,5001]);
  assert.match(invalid.errors[0].error,/row 2/);
  assert.match(invalid.errors[1].error,/serial/);
});
