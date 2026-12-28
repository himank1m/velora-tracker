-- Existing Phase 2 clients use these optional fields. Keep ledger rows intact.
alter table public.vehicles
 add column if not exists lifecycle_status text,
 add column if not exists variant text,
 add column if not exists vin text,
 add column if not exists engine_number text,
 add column if not exists color text,
 add column if not exists model_year integer,
 add column if not exists supplier_id uuid,
 add column if not exists linked_procurement_id text,
 add column if not exists linked_order_id text,
 add column if not exists linked_shipment_id text,
 add column if not exists arrival_date date,
 add column if not exists delivery_date date,
 add column if not exists notes text;

alter table public.finance_records
 add column if not exists record_type text,
 add column if not exists customer_ref text,
 add column if not exists order_ref text,
 add column if not exists total_sale_amount numeric(16,2),
 add column if not exists vehicle_cost numeric(16,2),
 add column if not exists procurement_cost numeric(16,2),
 add column if not exists freight_cost numeric(16,2),
 add column if not exists tax_duty_cost numeric(16,2),
 add column if not exists other_cost numeric(16,2),
 add column if not exists amount_paid numeric(16,2),
 add column if not exists invoice_status text,
 add column if not exists due_date date;
-- Keep text order IDs addressable without altering the UUID transaction columns.
create or replace function synchrony.facts(k text, j jsonb) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_object_agg(key,value) from jsonb_each(j)
 where key=any(array['status','created_at','quantity'] || case k
  when 'quotes' then array['customer_name','vehicle','valid_until','selling_price','purchase_cost','notes']
  when 'orders' then array['customer_name','order_number','vehicle','selling_price','purchase_cost','order_date']
  when 'customers' then array['name','active']
  when 'vehicles' then array['brand','model','location_name','linked_procurement_id','linked_order_id','linked_shipment_id','lifecycle_status']
  when 'shipments' then array['id','linked_order_id','customer_id','vehicle','origin_country','destination_country','eta','actual_delivery_date','customs_status','freight_cost','shipping_company','tracking_reference','delay_reason']
  when 'finance_records' then array['order_id','order_ref','shipment_id','amount','currency','record_type','payment_status','invoice_status','due_date','amount_paid','total_sale_amount']
  else array['id','request_id','procurement_id','linked_order_id','supplier_id','supplier_name','vehicle_brand','vehicle_model','expected_delivery_date','expected_arrival','actual_delivery_date','priority'] end)
$$;

-- Do not offer units already assigned outside Synchrony.
create function synchrony.stock_check() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_schema='synchrony' then
   if not exists(select from public.vehicles v where v.company_id=new.company and v.id=new.stock
      and coalesce(v.lifecycle_status,'In Inventory')='In Inventory'
      and nullif(v.linked_order_id::text,'') is null and nullif(v.linked_shipment_id::text,'') is null)
     then raise exception 'Stock already assigned or not in inventory'; end if;
 elsif (coalesce(new.lifecycle_status,'In Inventory')<>'In Inventory' or nullif(new.linked_order_id::text,'') is not null
       or nullif(new.linked_shipment_id::text,'') is not null)
       and exists(select from synchrony.hold h where h.company=new.company_id and h.stock=new.id)
   then raise exception 'Reconcile existing stock reservations first'; end if;
 return new;
end $$;
revoke all on function synchrony.stock_check() from public,anon,authenticated;
create trigger synchrony_stock_check before insert or update on synchrony.hold for each row execute function synchrony.stock_check();
create trigger synchrony_vehicle_check before update of lifecycle_status,linked_order_id,linked_shipment_id
 on public.vehicles for each row execute function synchrony.stock_check();
