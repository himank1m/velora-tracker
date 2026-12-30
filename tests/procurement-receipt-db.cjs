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
      'create table vehicles(id text primary key,company_id uuid,created_by uuid,brand text,model text,category text,quantity integer,purchase_price numeric,selling_price numeric,status text,lifecycle_status text,department text,location_name text,linked_procurement_id text,supplier_id uuid,arrival_date date,acquisition_date date);'+
      "insert into vehicles (id,company_id,brand,model,quantity,status,purchase_price) values('OLD','"+company+"','Mercedes-Benz','G63',70,'Reserved',100);"+
      "insert into procurement_requests(company_id,procurement_id,status) values('"+company+"','PRC-0001','In Transit');"+
      'grant usage on schema auth to authenticated;grant select,insert,update on all tables in schema public to authenticated;');
    await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'));
    await db.exec('set role authenticated');
    const request={procurement_id:'PRC-0001',vehicle_brand:'Mercedes-Benz',vehicle_model:'G63',quantity:1,
      supplier_id:actor,unit_buy_price:150,estimated_purchase_cost:175,status:'Arrived',actual_delivery_date:'2026-12-25',item_type:'Vehicle'};
    const receive=async (row,editing=null,scope=company)=>(await db.query(
      'select public.receive_procurement($1,$2::jsonb,$3) as receipt',[scope,JSON.stringify(row),editing])).rows[0].receipt;
    const stock=async ()=>(await db.query('select sum(quantity)::int as qty from vehicles where company_id=$1',[company])).rows[0].qty;
    await assert.rejects(receive(request,null,other),/Access denied/);
    await assert.rejects(receive({...request,item_type:'Service'}),/Check the vehicle/);
    const first=await receive(request,request.procurement_id);
    assert.deepEqual(first.request.inventory_ids,['VLM-0071']);
    assert.equal(first.vehicles[0].acquisition_date,'2026-12-25');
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
    const second=await receive({...request,procurement_id:'PRC-0002',quantity:2});
    assert.deepEqual(second.request.inventory_ids,['VLM-0073','VLM-0074']);
    assert.equal(await stock(),73);
    await db.exec("reset role; alter table vehicles add constraint test_block check(id <> 'VLM-0076'); set role authenticated");
    await assert.rejects(receive({...request,procurement_id:'PRC-0003',quantity:2}),/test_block/);
    assert.equal(await stock(),73);
    assert.equal((await db.query("select * from procurement_requests where procurement_id='PRC-0003'")).rows.length,0);
    await db.exec("reset role; delete from vehicles where id='VLM-0071'; set role authenticated");
    assert.equal((await receive(request,request.procurement_id)).added,0);
    await db.exec("reset role;update profiles set role='Logistics Manager';set role authenticated");
    await assert.rejects(receive(request,request.procurement_id),/Access denied/);
    console.log('Receipts passed: unit 71, links, repeated saves, cross-tenant IDs, rollback, deliberate removal and role restrictions.');
  } finally {await db.close()}
})().catch(err=>{console.error(err.message,err.where);process.exitCode=1});
