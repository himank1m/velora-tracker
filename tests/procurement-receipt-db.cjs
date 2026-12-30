// Disposable PostgreSQL only. No Supabase connection or live rows.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const company='00000000-0000-4000-8000-000000000001';
const other='00000000-0000-4000-8000-000000000002';
const actor='00000000-0000-4000-8000-000000000003';

(async()=>{
  const db=new PGlite();
  try {
    const core=fs.readFileSync('supabase/phase2-procurement-id-repair.sql','utf8');
    const requests=core.match(/create table if not exists public\.procurement_requests \([\s\S]*?\);/)[0];
    const migration=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_procurement_vehicle_receipts.sql'));
    await db.exec('create role anon; create role authenticated; create schema auth;'+
      "create function auth.uid() returns uuid language sql as $$select '"+actor+"'::uuid$$;"+
      'create table profiles(id uuid,role text);create table company_memberships(company_id uuid,user_id uuid,status text);'+
      "insert into profiles values('"+actor+"','Inventory Manager');insert into company_memberships values('"+company+"','"+actor+"','Active');"+
      requests+'alter table procurement_requests add column company_id uuid;'+
      'create table vehicles(id text primary key,company_id uuid,created_by uuid,brand text,model text,category text,quantity integer,purchase_price numeric,selling_price numeric,status text,lifecycle_status text,department text,location_name text,linked_procurement_id text,supplier_id uuid,arrival_date date,acquisition_date date,delivery_date date,variant text,color text,model_year integer,vin text,engine_number text);'+
      "insert into vehicles (id,company_id,brand,model,quantity,status,purchase_price) values('OLD','"+company+"','Mercedes-Benz','G63',70,'Reserved',100);"+
      "insert into procurement_requests(company_id,procurement_id,status) values('"+company+"','PRC-0001','In Transit');"+
      'grant usage on schema auth to authenticated;grant select,insert,update on all tables in schema public to authenticated;');
    await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'));
    const details=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_procurement_vehicle_details.sql'));
    await db.exec(fs.readFileSync('supabase/migrations/'+details,'utf8'));
    await db.exec('set role authenticated');
    const request={procurement_id:'PRC-0001',vehicle_brand:'Mercedes-Benz',vehicle_model:'G63',quantity:1,
      variant:'AMG',color:'Black',category:'SUV',model_year:2026,vin:'TEST001',engine_number:'00001',order_date:'2026-10-15',
      supplier_id:actor,unit_buy_price:150,estimated_purchase_cost:175,status:'Arrived',actual_delivery_date:'2026-12-25',item_type:'Vehicle'};
    const receive=async (row,editing=null,scope=company)=>(await db.query(
      'select public.receive_procurement($1,$2::jsonb,$3) as receipt',[scope,JSON.stringify(row),editing])).rows[0].receipt;
    const stock=async ()=>(await db.query('select sum(quantity)::int as qty from vehicles where company_id=$1',[company])).rows[0].qty;
    await assert.rejects(receive(request,null,other),/Access denied/);
    await assert.rejects(receive({...request,item_type:'Service'}),/Check the vehicle/);
    const first=await receive(request,request.procurement_id);
    assert.deepEqual(first.request.inventory_ids,['VLM-0071']);
    assert.equal(first.vehicles[0].acquisition_date,'2026-10-15');
    assert.equal(first.vehicles[0].arrival_date,'2026-12-25');
    assert.equal(first.vehicles[0].delivery_date,'2026-12-25');
    for (const key of ['category','variant','color','model_year','vin','engine_number']) {
      assert.equal(first.request[key],request[key]);
      assert.equal(first.vehicles[0][key],request[key]);
    }
    assert.equal(first.vehicles[0].purchase_price,150);
    assert.equal(first.vehicles[0].supplier_id,actor);
    assert.equal(first.vehicles[0].linked_procurement_id,'PRC-0001');
    assert.equal(await stock(),71);
    assert.deepEqual((await db.query("select quantity,status from vehicles where id='OLD'")).rows,[{quantity:70,status:'Reserved'}]);
    for (const status of ['Arrived','Received','Added To Inventory']) {
      assert.equal((await receive({...request,status},request.procurement_id)).added,0);
      assert.equal(await stock(),71);
    }
    await db.exec("reset role; insert into vehicles(id,company_id,quantity) values('VLM-0072','"+other+"',50);set role authenticated");
    const batch={...request,procurement_id:'PRC-0002',quantity:2,vin:'TEST002',engine_number:'00002',
      additional_units:[{vin:'TEST003',engine_number:'00003'}]};
    await assert.rejects(receive({...batch,vin:'test003'}),/unique VINs/);
    await assert.rejects(receive({...batch,order_date:'2026-12-26'}),/earlier/);
    const second=await receive(batch);
    assert.deepEqual(second.request.inventory_ids,['VLM-0073','VLM-0074']);
    assert.deepEqual(second.vehicles.map(v=>[v.vin,v.engine_number]),[['TEST002','00002'],['TEST003','00003']]);
    await db.exec("update vehicles set status='Reserved', color='Blue' where id='VLM-0074'");
    const corrected=await receive({...batch,additional_units:[{vin:'TEST004',engine_number:'00003'}],
      order_date:'2026-10-12',actual_delivery_date:'2026-12-24'},batch.procurement_id);
    assert.equal(corrected.added,0);
    assert.deepEqual(corrected.vehicles.map(v=>[v.vin,v.engine_number,v.color,v.status]),
      [['TEST002','00002','Black','Available'],['TEST004','00003','Blue','Reserved']]);
    assert.ok(corrected.vehicles.every(v=>v.delivery_date==='2026-12-24' && v.acquisition_date==='2026-10-12'));
    assert.equal(await stock(),73);
    await db.exec("reset role; alter table vehicles add constraint test_block check(id <> 'VLM-0076'); set role authenticated");
    await assert.rejects(receive({...request,procurement_id:'PRC-0003',quantity:2}),/test_block/);
    assert.equal(await stock(),73);
    assert.equal((await db.query("select * from procurement_requests where procurement_id='PRC-0003'")).rows.length,0);
    await db.exec("reset role; delete from vehicles where id='VLM-0071'; set role authenticated");
    assert.equal((await receive(request,request.procurement_id)).added,0);
    const legacy=await receive({procurement_id:'PRC-0004',vehicle_brand:'Test',vehicle_model:'Classic',quantity:1,status:'Arrived'});
    assert.equal(legacy.vehicles[0].acquisition_date,null);
    assert.equal(legacy.vehicles[0].delivery_date,legacy.request.actual_delivery_date);
    assert.equal(legacy.vehicles[0].category,'Procured Vehicle');
    await db.exec("reset role;update profiles set role='Logistics Manager';set role authenticated");
    await assert.rejects(receive(request,request.procurement_id),/Access denied/);
    console.log('Receipts passed with unit 71, dates, batch identifiers, corrections, legacy data, cross-tenant IDs, rollback and roles.');
  } finally {await db.close()}
})().catch(err=>{console.error(err.message,err.where);process.exitCode=1});
