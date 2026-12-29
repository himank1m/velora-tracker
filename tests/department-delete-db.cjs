// Isolated PostgreSQL integration test. Requires @electric-sql/pglite, no live credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

(async () => {
  const db = new PGlite();
  const company = '00000000-0000-4000-8000-000000000001';
  const other = '00000000-0000-4000-8000-000000000002';
  const directory = 'supabase/migrations/';
  const migration = fs.readdirSync(directory).find(f=>f.endsWith('_department_bulk_delete.sql'));
  const sweep = async (table, snapshot=null, scope=company) =>
    (await db.query('select public.department_bulk_delete($1,$2,$3) as result',[scope,table,snapshot])).rows[0].result;
  try {
    await db.exec(`
      create role authenticated;
      create role anon;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select '${company}'::uuid $$;
      create table profiles (id uuid, role text);
      create table company_memberships (user_id uuid, company_id uuid, status text);
      insert into profiles values ('${company}','Inventory Manager');
      insert into company_memberships values ('${company}','${company}','Active'), ('${company}','${other}','Inactive');
      create table vehicles(id int primary key, company_id uuid, model text);
      insert into vehicles select i,'${company}','A' from generate_series(1,1200) i;
      insert into vehicles values (1201,'${other}','B');
      create table suppliers (like vehicles);
      create table documents(id int, company_id uuid, storage_path text);
      insert into documents values(1,'${company}','a'),(2,'${company}','b'),(3,'${other}','c');
      create table employees (id int primary key, company_id uuid, manager int references employees on delete set null);
      create table payroll_records(id int, company_id uuid, employee_id int references employees on delete cascade);
      insert into employees values(1,'${company}',null),(2,'${company}',1);
      insert into payroll_records values(1,'${company}',1);
      grant usage on schema auth to authenticated;
      grant select,update,delete on all tables in schema public to authenticated;
      alter table vehicles enable row level security;
      create policy readable on vehicles for select using(true);
      create policy editable on vehicles for update using(true);
      create policy deletable on vehicles for delete using(id<>20);
    `);
    await db.exec(fs.readFileSync(directory+ migration, 'utf8'));
    await db.exec('set role anon');
    await assert.rejects(sweep('vehicles'), /permission denied/);
    await db.exec('set role authenticated');
    await assert.rejects(sweep('vehicles',null,other), /Access denied/);
    await assert.rejects(sweep('quotes'), /Access denied/);
    await assert.rejects(sweep('vehicles; delete from profiles'), /Unsupported/);
    await assert.rejects(sweep('documents'), /Access denied/);
    await assert.rejects(sweep('profiles'), /Unsupported/);
    const first = await sweep('vehicles');
    assert.equal(first.count,1200);
    await assert.rejects(sweep('vehicles',first.snapshot), /protected/);
    assert.deepEqual(await sweep('vehicles'),first);
    await db.exec(`reset role; alter policy deletable on vehicles using(true);
      update vehicles set model='New' where id=2;
      create function guard_vehicle() returns trigger language plpgsql as $$
        begin if old.id=999 then raise exception 'Protected stock'; end if; return old; end; $$;
      create trigger guard after delete on vehicles for each row execute function guard_vehicle();
      set role authenticated;`);
    await assert.rejects(sweep('vehicles',first.snapshot), /Records changed/);
    const latest = await sweep('vehicles');
    await assert.rejects(sweep('vehicles', latest.snapshot), /Protected stock/);
    assert.deepEqual(await sweep('vehicles'),latest);
    await db.exec('reset role; drop trigger guard on vehicles; set role authenticated');
    assert.deepEqual(await sweep('vehicles',latest.snapshot), {deleted:1200});
    await assert.rejects(sweep('vehicles',latest.snapshot), /Records changed/);
    assert.deepEqual((await db.query('select id from vehicles')).rows,[{id:1201}]);
    await db.exec("reset role; update profiles set role='Company Manager'; set role authenticated");
    const files = await sweep('documents');
    assert.equal(files.count,2);
    assert.deepEqual(await sweep('documents',files.snapshot),{deleted:2});
    assert.equal((await sweep('documents')).count,0);
    assert.deepEqual((await db.query('select storage_path from documents where trashed_at is null')).rows,[{storage_path:'c'}]);
    await db.exec('update documents set trashed_at = null where id=2');
    assert.equal((await sweep('documents')).count,1);
    await assert.rejects(sweep('employees'),/linked HR/);
    const payroll = await sweep('payroll_records');
    assert.equal(payroll.count,1);
    await sweep('payroll_records',payroll.snapshot);
    const staff = await sweep('employees');
    assert.deepEqual(await sweep('employees',staff.snapshot), {deleted:2});
    console.log('Department delete SQL passed: roles, tenants, 1200 rows, RLS, triggers, stale previews, HR links.');
  } finally {
    await db.close();
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
