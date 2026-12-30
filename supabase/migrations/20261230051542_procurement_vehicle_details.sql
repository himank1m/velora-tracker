-- Vehicle specifications are shared. Additional identifiers follow inventory_ids
-- starting at vehicle 2. Unknown dates stay null on legacy requests.
alter table public.procurement_requests
  add column variant text,
  add column category text,
  add column color text,
  add column model_year integer,
  add column vin text,
  add column engine_number text,
  add column additional_units jsonb check (jsonb_typeof(additional_units) = 'array'),
  add column order_date date;

create or replace function public.receive_procurement(p_company uuid, p_request jsonb, p_edit_id text default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  req public.procurement_requests%rowtype;
  previous public.procurement_requests%rowtype;
  saved public.procurement_requests%rowtype;
  receipt text[];
  units jsonb;
  old_units jsonb;
  counter numeric;
  price numeric;
  stock jsonb;
  unit_id text;
  posted integer := 0;
begin
  if not exists (
    select from public.profiles p join public.company_memberships m on m.user_id=p.id
    where p.id=actor and m.company_id=p_company and m.status='Active'
      and p.role in ('CEO','Company Manager','Inventory Manager')
  ) then
    raise exception 'Access denied' using errcode='42501';
  end if;

  req := jsonb_populate_record(null::public.procurement_requests, p_request);
  if req.status is null or req.status not in ('Arrived','Received','Added To Inventory')
    or lower(coalesce(req.item_type,'Vehicle')) <> 'vehicle'
    or nullif(trim(req.procurement_id),'') is null or nullif(trim(req.vehicle_brand),'') is null
    or nullif(trim(req.vehicle_model),'') is null or coalesce(req.quantity,0) < 1 then
    raise exception 'Check the vehicle, quantity and arrival status.';
  end if;

  if p_edit_id is not null then
    select * into previous from public.procurement_requests
      where company_id=p_company and procurement_id=p_edit_id for update;
    if not found or req.procurement_id <> p_edit_id then
      raise exception 'This procurement request changed. Refresh before retrying.';
    end if;
    -- A client opened before the upgrade may omit the new fields.
    req := jsonb_populate_record(previous, p_request);
    receipt := previous.inventory_ids;
    -- Older versions linked stock to the request without storing a receipt.
    if receipt is null then
      select array_agg(id order by id) into receipt from public.vehicles
        where company_id=p_company and linked_procurement_id=p_edit_id;
    end if;
  end if;

  req.order_date := coalesce(req.order_date,previous.order_date);
  req.actual_delivery_date := coalesce(req.actual_delivery_date,previous.actual_delivery_date,current_date);
  if req.actual_delivery_date < req.order_date then
    raise exception 'Actual delivery cannot be earlier than the order date.';
  end if;
  if req.model_year not between 1900 and 2100 then
    raise exception 'Enter a model year between 1900 and 2100.';
  end if;
  units := jsonb_build_array(jsonb_build_object('vin',req.vin,'engine_number',req.engine_number))
    || coalesce(req.additional_units,'[]'::jsonb);
  if jsonb_array_length(units) > req.quantity or exists (
    select 1 from jsonb_array_elements(units) u
    cross join lateral (values ('vin',u->>'vin'),('engine',u->>'engine_number')) as ids(kind,val)
    where nullif(trim(val),'') is not null
    group by kind,upper(trim(val)) having count(*) > 1
  ) then
    raise exception 'Check the quantity and use unique VINs and engine numbers for each vehicle.';
  end if;

  if p_edit_id is null then
    insert into public.procurement_requests (
      procurement_id,company_id,created_by,vehicle_brand,vehicle_model,quantity,supplier_id,supplier_name,
      supplier_country,estimated_purchase_cost,estimated_freight_cost,item_type,unit_buy_price,
      approved_purchase_amount,currency,linked_order_id,expected_delivery_date,actual_delivery_date,
      payment_status,priority,requested_by,status,notes,
      variant,category,color,model_year,vin,engine_number,additional_units,order_date
    ) values (
      req.procurement_id,p_company,actor,req.vehicle_brand,req.vehicle_model,req.quantity,req.supplier_id,
      req.supplier_name,req.supplier_country,coalesce(req.estimated_purchase_cost,0),coalesce(req.estimated_freight_cost,0),
      'Vehicle',req.unit_buy_price,req.approved_purchase_amount,req.currency,req.linked_order_id,
      req.expected_delivery_date,req.actual_delivery_date,req.payment_status,req.priority,req.requested_by,req.status,req.notes,
      req.variant,req.category,req.color,req.model_year,req.vin,req.engine_number,req.additional_units,req.order_date
    ) returning * into saved;
  else
    update public.procurement_requests set
      vehicle_brand=req.vehicle_brand, vehicle_model=req.vehicle_model, quantity=req.quantity,
      variant=req.variant, category=req.category, color=req.color, model_year=req.model_year,
      vin=req.vin, engine_number=req.engine_number, additional_units=req.additional_units, order_date=req.order_date,
      supplier_id=req.supplier_id, supplier_name=req.supplier_name, supplier_country=req.supplier_country,
      estimated_purchase_cost=coalesce(req.estimated_purchase_cost,0), estimated_freight_cost=coalesce(req.estimated_freight_cost,0),
      item_type='Vehicle', unit_buy_price=req.unit_buy_price, approved_purchase_amount=req.approved_purchase_amount,
      currency=req.currency, linked_order_id=req.linked_order_id, expected_delivery_date=req.expected_delivery_date,
      actual_delivery_date=req.actual_delivery_date, payment_status=req.payment_status, priority=req.priority,
      requested_by=req.requested_by, status=req.status, notes=req.notes, updated_at=now()
    where company_id=p_company and procurement_id=p_edit_id returning * into saved;
    if not found then raise exception 'Could not save the procurement request.'; end if;
  end if;

  if receipt is null then
    -- Serialize concurrent receipts per company. Legacy rows may contain
    -- many units, so account for unit count as well as existing VLM numbers.
    perform pg_advisory_xact_lock(hashtextextended('velora.stock.' || p_company::text,0));
    select greatest(coalesce(sum(greatest(quantity,0)),0),
      coalesce(max(substring(upper(id) from '^VLM-([0-9]+)$')::numeric),0))
      into counter from public.vehicles where company_id=p_company;
    receipt := array[]::text[];
    price := coalesce(nullif(saved.unit_buy_price,0),saved.estimated_purchase_cost,0);
    while posted < saved.quantity loop
      counter := counter + 1;
      unit_id := 'VLM-' || lpad(counter::text,greatest(4,length(counter::text)),'0');
      -- The vehicle primary key is global. Never overwrite another company's ID.
      insert into public.vehicles (
        id,company_id,created_by,brand,model,category,quantity,purchase_price,selling_price,
        status,lifecycle_status,department,location_name,linked_procurement_id,supplier_id,
        variant,color,model_year,vin,engine_number,acquisition_date,arrival_date,delivery_date
      ) values (
        unit_id,p_company,actor,saved.vehicle_brand,saved.vehicle_model,
        coalesce(nullif(trim(saved.category),''),'Procured Vehicle'),1,price,price,
        'Available','In Inventory','Inventory','',saved.procurement_id,saved.supplier_id,
        saved.variant,saved.color,saved.model_year,nullif(trim(units->posted->>'vin'),''),
        nullif(trim(units->posted->>'engine_number'),''),saved.order_date,saved.actual_delivery_date,saved.actual_delivery_date
      ) on conflict (id) do nothing;
      if found then
        receipt := array_append(receipt,unit_id);
        posted := posted + 1;
      end if;
    end loop;
  else
    -- A correction follows the original receipt order, even if one unit has
    -- since been removed. Leave independent inventory changes untouched.
    old_units := jsonb_build_array(jsonb_build_object('vin',previous.vin,'engine_number',previous.engine_number))
      || coalesce(previous.additional_units,'[]'::jsonb);
    update public.vehicles v set
      brand = case when saved.vehicle_brand is distinct from previous.vehicle_brand then saved.vehicle_brand else v.brand end,
      model = case when saved.vehicle_model is distinct from previous.vehicle_model then saved.vehicle_model else v.model end,
      variant = case when saved.variant is distinct from previous.variant then saved.variant else v.variant end,
      category = case when saved.category is distinct from previous.category
        then coalesce(nullif(trim(saved.category),''),'Procured Vehicle') else v.category end,
      color = case when saved.color is distinct from previous.color then saved.color else v.color end,
      model_year = case when saved.model_year is distinct from previous.model_year then saved.model_year else v.model_year end,
      vin = case when ids.vin is distinct from ids.old_vin then ids.vin else v.vin end,
      engine_number = case when ids.engine is distinct from ids.old_engine then ids.engine else v.engine_number end,
      acquisition_date = case when saved.order_date is distinct from previous.order_date then saved.order_date else v.acquisition_date end,
      arrival_date = case when saved.actual_delivery_date is distinct from previous.actual_delivery_date then saved.actual_delivery_date else v.arrival_date end,
      delivery_date = case when saved.actual_delivery_date is distinct from previous.actual_delivery_date then saved.actual_delivery_date else v.delivery_date end
    from (
      select r.id, nullif(trim(units->(r.pos::int-1)->>'vin'),'') as vin,
             nullif(trim(old_units->(r.pos::int-1)->>'vin'),'') as old_vin,
             nullif(trim(units->(r.pos::int-1)->>'engine_number'),'') as engine,
             nullif(trim(old_units->(r.pos::int-1)->>'engine_number'),'') as old_engine
      from unnest(receipt) with ordinality r(id,pos)
    ) ids
    where v.company_id=p_company and v.id=ids.id and v.linked_procurement_id=saved.procurement_id
      and (saved.vehicle_brand,saved.vehicle_model,saved.variant,saved.category,saved.color,saved.model_year,
           saved.order_date,saved.actual_delivery_date,ids.vin,ids.engine)
        is distinct from (previous.vehicle_brand,previous.vehicle_model,previous.variant,previous.category,
           previous.color,previous.model_year,previous.order_date,previous.actual_delivery_date,ids.old_vin,ids.old_engine);
  end if;

  if saved.inventory_ids is distinct from receipt then
    update public.procurement_requests set inventory_ids=receipt
      where company_id=p_company and procurement_id=req.procurement_id returning * into saved;
    if not found then raise exception 'Could not record the receipt.'; end if;
  end if;

  select coalesce(jsonb_agg(to_jsonb(v) order by v.id),'[]'::jsonb) into stock
    from public.vehicles v where v.company_id=p_company and v.id=any(receipt)
      and v.linked_procurement_id=saved.procurement_id;
  if posted>0 and jsonb_array_length(stock)<>posted then raise exception 'Could not verify all received vehicles.'; end if;
  return jsonb_build_object('request',to_jsonb(saved),'vehicles',stock,'added',posted);
end;
$$;

revoke execute on function public.receive_procurement(uuid,jsonb,text) from public, anon;
grant execute on function public.receive_procurement(uuid,jsonb,text) to authenticated;
