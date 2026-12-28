-- Business writes append to an ordered, replayable company journal. Consumers
-- calculate decisions independently. They have no write access to source rows.
create schema synchrony;
revoke all on schema synchrony from public,anon,authenticated;
create table synchrony.clock(company uuid primary key references public.companies(id), rev bigint not null default 0);
create table synchrony.event(
 company uuid references synchrony.clock, seq bigint, kind text not null, ref text not null,
 actor uuid, at timestamptz default clock_timestamp(), data jsonb, primary key(company,seq)
);
create index sync_record on synchrony.event(company,kind,ref,seq desc);
create table synchrony.sale(
 company uuid references synchrony.clock, quote text, sale text not null, primary key(company,quote), unique(company,sale)
);
create table synchrony.hold(
 company uuid, sale text, stock text, units integer not null check(units>0),
 primary key(company,sale,stock), foreign key(company,sale) references synchrony.sale(company,sale)
);
create index sync_stock on synchrony.hold(company,stock);
alter table synchrony.clock enable row level security;
alter table synchrony.event enable row level security;
alter table synchrony.sale enable row level security;
alter table synchrony.hold enable row level security;
revoke all on all tables in schema synchrony from public,anon,authenticated;

create function synchrony.emit(c uuid,k text,r text,d jsonb,by_user uuid)
returns void language plpgsql set search_path='' as $$
declare n bigint;
begin
 if c is null or nullif(r,'') is null then return; end if;
 insert into synchrony.clock values(c,1) on conflict(company) do update set rev=synchrony.clock.rev+1 returning rev into n;
 insert into synchrony.event(company,seq,kind,ref,data,actor) values(c,n,k,r,d,by_user);
end $$;

-- Whitelist source facts. No contact details, HR data, bank data or general notes.
create function synchrony.facts(k text, j jsonb) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_object_agg(key,value) from jsonb_each(j)
 where key=any(array['status','created_at','quantity'] || case k
  when 'quotes' then array['customer_name','vehicle','valid_until','selling_price','purchase_cost','notes']
  when 'orders' then array['customer_name','order_number','vehicle','selling_price','purchase_cost','order_date']
  when 'customers' then array['name','active']
  when 'vehicles' then array['brand','model','location_name']
  when 'shipments' then array['id','linked_order_id','customer_id','vehicle','origin_country','destination_country','eta','actual_delivery_date','customs_status','freight_cost','shipping_company','tracking_reference','delay_reason']
  when 'finance_records' then array['order_id','shipment_id','amount','currency','record_type','payment_status','invoice_status','due_date','amount_paid','total_sale_amount']
  else array['id','request_id','procurement_id','linked_order_id','supplier_id','supplier_name','vehicle_brand','vehicle_model','expected_delivery_date','expected_arrival','actual_delivery_date','priority'] end)
$$;
create function synchrony.capture() returns trigger language plpgsql security definer set search_path='' as $$
declare
 k text:=tg_table_name; keycol text:=tg_argv[0]; a jsonb:=to_jsonb(old); b jsonb:=to_jsonb(new);
 c uuid:=coalesce(b->>'company_id',a->>'company_id')::uuid; r text:=coalesce(b->>keycol,a->>keycol);
 held int;
begin
 if tg_op='UPDATE' and (a->>keycol is distinct from b->>keycol or a->>'company_id' is distinct from b->>'company_id') then
   if k in ('quotes','orders','vehicles') then raise exception 'Keep the original company and record ID'; end if;
   perform synchrony.emit((a->>'company_id')::uuid,k,a->>keycol,null,auth.uid());
   a:=null;
 end if;
 if k='vehicles' and tg_op<>'INSERT' then
   select sum(units) into held from synchrony.hold where company=c and stock=r;
   if held>0 and (b is null or coalesce((b->>'quantity')::int,0)<held or b->>'status' is distinct from 'Available'
     or a->>'brand' is distinct from b->>'brand' or a->>'model' is distinct from b->>'model') then
     raise exception 'Stock committed to a sale. Reconcile the allocation first';
   end if;
 end if;
 if k='orders' and tg_op<>'INSERT' and exists(select from synchrony.sale where company=c and sale=r)
   and (b is null or (a-'status'-'location_name'-'department'-'updated_at') is distinct from (b-'status'-'location_name'-'department'-'updated_at') or b->>'status'='Inquiry' or (a->>'status' in ('Delivered','Completed') and b->>'status' not in ('Delivered','Completed'))) then
   raise exception 'Locked sale. Only update progress, location or department';
 end if;
 if k='quotes' and tg_op<>'UPDATE' and exists(select from synchrony.sale where company=c and quote=r) then
   raise exception 'Preserve the quote linked to a locked sale';
 end if;
 if tg_op<>'UPDATE' or synchrony.facts(k,a) is distinct from synchrony.facts(k,b) then
   perform synchrony.emit(c,k,r,synchrony.facts(k,b),auth.uid());
 end if;
 return null;
end $$;
do $$
declare k text; col text;
begin
 for k,col in select * from (values ('customers','id'),('vehicles','id'),('quotes','quote_id'),('orders','id'),
 ('procurement_requests','procurement_id'),('procurement_orders','id'),('shipments','shipment_id'),('finance_records','id')) as src(t,id)
 loop
  execute format('create trigger synchrony_capture after insert or update or delete on public.%I for each row execute function synchrony.capture(%L)',k,col);
  execute format('select synchrony.emit(company_id,%L,%I::text,synchrony.facts(%L,to_jsonb(t)) || jsonb_build_object(''baseline'',true),null) from public.%I t order by company_id,%I',k,col,k,k,col);
 end loop;
end $$;

-- Keep ATLAS the source of identity, movement and receipt. No GPS or private notes.
create function synchrony.movement(j jsonb) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_object_agg(key,value) from jsonb_each(j)
 where key in ('origin','destination','status','shipment','ids','eta')
$$;
create function synchrony.capture_movement() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.payload->>'kind' in ('move','stage') then
   perform synchrony.emit(new.company,'transfers',new.payload->>'id',synchrony.movement(new.payload),new.actor);
 end if;
 return null;
end $$;
create trigger synchrony_movement after insert on atlas.event for each row execute function synchrony.capture_movement();
do $$
declare e record;
begin
 for e in select * from atlas.event where payload->>'kind' in ('move','stage') order by company,revision loop
   perform synchrony.emit(e.company,'transfers',e.payload->>'id',synchrony.movement(e.payload)||jsonb_build_object('baseline',true,'recorded',e.recorded),e.actor);
 end loop;
end $$;

-- The same field projection protects both live and historic deliveries.
create function synchrony.visible(k text,d jsonb,r text) returns jsonb language sql immutable set search_path='' as $$
 select case when d is null then null when r in ('CEO','Company Manager') then d
  when k='task' and d->>'department'<>all(case r when 'Inventory Manager' then array['Inventory','Procurement']
    when 'Logistics Manager' then array['Shipment','Freight','Customs'] else array['Finance'] end) then null
  when r='Finance Manager' and k='transfers' then d-'ids'
  when r='Finance Manager' then d
  when k='finance_records' then null
  when k='customers' then jsonb_build_object('active',d->'active')
  else d - array['purchase_cost','selling_price','notes','customer_name','payment','freight_cost','estimate','amount','customer','reason','delay_reason'] end
$$;

create function synchrony.run(c uuid, cursor_seq bigint, cmd jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u uuid:=auth.uid(); r text; admin boolean; n bigint; outbox jsonb; k text:=cmd->>'kind'; ctx text:=cmd->>'ref';
 d jsonb:=cmd->'data'; q public.quotes%rowtype; plan jsonb; sale_id text; stock_id text; available int; needed int; units int;
begin
 select p.role into r from public.profiles p join public.company_memberships m on m.user_id=p.id
 where m.company_id=c and m.status='Active' and p.id=u;
 if r is null or r not in ('CEO','Company Manager','Finance Manager','Inventory Manager','Logistics Manager') then raise exception 'Access denied'; end if;
 admin:=r in ('CEO','Company Manager');
 select coalesce((select rev from synchrony.clock where company=c),0) into n;
 if cursor_seq is null or cursor_seq<0 or cursor_seq>n then raise exception 'Invalid cursor'; end if;
 if cmd is not null then
   insert into synchrony.clock(company) values(c) on conflict do nothing;
   select rev into n from synchrony.clock where company=c for update;
   if cursor_seq is distinct from n then raise exception 'Operation changed. Refresh and review before retrying'; end if;
   if jsonb_typeof(cmd->'ref') is distinct from 'string' or nullif(ctx,'') is null or length(cmd::text)>8192 or jsonb_typeof(d) is distinct from 'object'
     or exists(select from jsonb_each(d) j where jsonb_typeof(j.value) <> 'string') then raise exception 'Invalid decision'; end if;
   if not admin and k is distinct from 'task' then raise exception 'Executive approval required'; end if;
   if k in ('plan','task') and not exists(
    select 1 from synchrony.event where company=c and kind=split_part(ctx,':',1)
      and ref=substr(ctx,strpos(ctx,':')+1) and kind in ('quotes','orders','procurement_requests','procurement_orders','shipments','transfers')
   ) then raise exception 'Unknown business context'; end if;
   case k
    when 'plan' then
      if coalesce(d->>'route','') not in ('Review','Pickup','Domestic','International') or
       (nullif(d->>'estimate','')::numeric < 0) then raise exception 'Invalid route or estimate'; end if;
      if coalesce(d->>'customer','')<>'' and not exists(select from public.customers where company_id=c and id=d->>'customer' and active is not false) then raise exception 'Unknown customer'; end if;
      perform synchrony.emit(c,k,ctx,d,u);
    when 'rule' then
      if ctx<>'company' or coalesce(d->>'id','') !~ '^[A-Za-z0-9_-]{1,64}$'
        or coalesce(d->>'department','') not in ('Inventory','Sales','Procurement','Finance','Freight','Shipment','Customs')
        or coalesce(d->>'trigger','') not in ('Shortage','Delay','Accepted','Confirmed','International','Due soon','Transfer')
        or coalesce(d->>'until','') not in ('Review','Allocated','Receipt','Clearance','Payment')
        or nullif(trim(d->>'action'),'') is null then raise exception 'Invalid preparation rule'; end if;
      perform synchrony.emit(c,k,ctx,d,u);
    when 'policy' then
      if ctx<>'company' or coalesce(d->>'days','') !~ '^[0-9]{1,3}$' or coalesce(d->>'route','') not in ('Review','Pickup','Domestic','International') then raise exception 'Invalid policy'; end if;
      perform synchrony.emit(c,k,ctx,d,u);
    when 'task' then
      if nullif(d->>'department','') is null or synchrony.visible('task',d,r) is null
        or nullif(d->>'step','') is null or coalesce(d->>'state','') not in ('Open','In progress','Reviewed')
        or (not admin and d ? 'owner') or coalesce(d->>'department','') not in ('Inventory','Sales','Procurement','Finance','Freight','Shipment','Customs') then raise exception 'Invalid assignment or department'; end if;
      if coalesce(d->>'owner','')<>'' and not exists(select from public.employees where company_id=c and status='Active' and id::text=d->>'owner') then raise exception 'Select an active employee'; end if;
      perform synchrony.emit(c,k,ctx,d,u);
    when 'lock','allocate' then
      select * into q from public.quotes where company_id=c and quote_id=substr(ctx,8) and left(ctx,7)='quotes:' for update nowait;
      if not found then raise exception 'Missing quote'; end if;
      select data into plan from synchrony.event where company=c and kind='plan' and ref=ctx order by seq desc limit 1;
      if k='lock' then
        if q.status is distinct from 'Accepted' or q.valid_until is null or q.valid_until<current_date
           or coalesce(q.quantity,0)<1 or coalesce(q.selling_price,0)<=0 or nullif(trim(q.vehicle),'') is null
           or nullif(trim(plan->>'payment'),'') is null or coalesce(d->>'confirmed','')<>'yes'
           or not exists(select from public.customers where company_id=c and id=plan->>'customer' and active is not false and lower(trim(name))=lower(trim(q.customer_name))) then
          raise exception 'Verify accepted version, validity, customer, price and payment terms'; end if;
        sale_id:=gen_random_uuid()::text;
        insert into synchrony.sale values(c,q.quote_id,sale_id);
        insert into public.orders(id,company_id,order_number,customer_name,vehicle,quantity,order_date,purchase_cost,selling_price,status,location_name,department,created_by)
        values(sale_id,c,'SO-'||sale_id,q.customer_name,q.vehicle,q.quantity,current_date,q.purchase_cost,q.selling_price,'Confirmed',q.location_name,'Sales',u);
        perform synchrony.emit(c,k,ctx,jsonb_build_object('order',sale_id,'customer',plan->>'customer','version',n,'payment',plan->>'payment'),u);
      else
        select sale into sale_id from synchrony.sale where company=c and quote=q.quote_id;
        if sale_id is null then raise exception 'Lock the sale first'; end if;
      end if;
      stock_id:=nullif(d->>'stock','');
      if stock_id is not null then
        if d->>'confirmed' is distinct from 'yes' then raise exception 'Confirm reservation'; end if;
        select quantity into needed from public.orders where company_id=c and id=sale_id and status not in ('Delivered','Completed');
        select v.quantity into available from public.vehicles v join public.orders o on o.company_id=v.company_id and o.id=sale_id
         where v.company_id=c and v.id=stock_id and v.status='Available' and lower(trim(v.brand||' '||v.model))=lower(trim(o.vehicle)) for update of v nowait;
        units:=(d->>'units')::integer;
        if available is null or needed is null or units is null or units<1
          or units>available-coalesce((select sum(h.units) from synchrony.hold h where h.company=c and h.stock=stock_id),0)
          or units>needed-coalesce((select sum(h.units) from synchrony.hold h where h.company=c and h.sale=sale_id),0)
          then raise exception 'Allocation exceeds free or required quantity'; end if;
        insert into synchrony.hold as h values(c,sale_id,stock_id,units)
          on conflict(company,sale,stock) do update set units=h.units+excluded.units;
        perform synchrony.emit(c,'allocate',ctx,jsonb_build_object('order',sale_id,'stock',stock_id,'units',units),u);
      elsif k='allocate' then raise exception 'Select stock'; end if;
    when 'settle' then
      select sale into sale_id from synchrony.sale where company=c and quote=substr(ctx,8) and left(ctx,7)='quotes:';
      stock_id:=d->>'stock';
      if coalesce(d->>'confirmed','')<>'yes' or nullif(trim(d->>'reason'),'') is null or not exists(
       select from public.orders where company_id=c and id=sale_id and status in ('Delivered','Completed')) then raise exception 'Confirm delivery first'; end if;
      perform 1 from public.vehicles where company_id=c and id=stock_id for update nowait;
      delete from synchrony.hold h where h.company=c and h.sale=sale_id and h.stock=stock_id returning h.units into units;
      if not found then raise exception 'Missing allocation'; end if;
      update public.vehicles set quantity=quantity-units,status=case when quantity=units then 'Sold' else status end where company_id=c and id=stock_id;
      perform synchrony.emit(c,k,ctx,jsonb_build_object('order',sale_id,'stock',stock_id,'units',units,'reason',d->>'reason'),u);
    else raise exception 'Unknown command'; end case;
   select rev into n from synchrony.clock where company=c;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('seq',seq,'at',at,'actor',actor,'kind',kind,'ref',ref,'data',filtered) order by seq),'[]'::jsonb)
 into outbox from (
   select seq,at,actor,kind,ref,data,synchrony.visible(kind,data,r) filtered from synchrony.event
   where company=c and seq>coalesce(cursor_seq,0) and seq<=least(n,cursor_seq+500) and (kind<>'finance_records' or admin or r='Finance Manager')
 ) t where filtered is not null or data is null;
 return jsonb_build_object('revision',least(n,cursor_seq+500),'more',n>cursor_seq+500,'events',outbox);
end $$;
revoke all on all functions in schema synchrony from public,anon,authenticated;
grant usage on schema synchrony to authenticated;
grant execute on function synchrony.run(uuid,bigint,jsonb) to authenticated;
create function public.synchrony_sync(company uuid,since bigint,command jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
 select synchrony.run(company,since,command)
$$;
revoke all on function public.synchrony_sync(uuid,bigint,jsonb) from public,anon;
grant execute on function public.synchrony_sync(uuid,bigint,jsonb) to authenticated;
