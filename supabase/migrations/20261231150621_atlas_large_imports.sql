-- One workspace revision check and a single ordered journal write for the
-- entire file. Keep the public RPC signature and the existing event triggers.
create function atlas.import_assets(c uuid, expected bigint, items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  item jsonb;
  n integer := 0;
  total integer;
begin
  if u is null or not exists (
    select from public.profiles p join public.company_memberships m on m.user_id=p.id
    where p.id=u and m.company_id=c and m.status='Active'
      and p.role in ('CEO','Company Manager','Inventory Manager')
  ) then raise exception 'Inventory permission required' using errcode='42501'; end if;
  if expected is null or expected < 0 or jsonb_typeof(items) is distinct from 'array' then
    raise exception 'Invalid asset import';
  end if;
  total := jsonb_array_length(items);
  if total not between 1 and 5000 then
    raise exception 'Provide 1 to 5000 ATLAS assets in a single batch';
  end if;
  if octet_length(items::text) > 10000000 then
    raise exception 'Asset details exceed 10 MB. Split the file into smaller batches.';
  end if;

  -- Same lock as atlas.run. The reserved range is rolled back with any failed
  -- row, including conflicts with retained identities from deleted assets.
  update atlas.workspace set revision=revision+total where company=c and revision=expected;
  if not found then raise exception 'Workspace changed. Refresh ATLAS before retrying.'; end if;

  for item in select value from jsonb_array_elements(items) loop
    n := n + 1;
    if item->>'kind' is distinct from 'asset' or nullif(trim(item->>'category'),'') is null
       or nullif(trim(item->>'status'),'') is null
       or exists(select from jsonb_each(item) f where jsonb_typeof(f.value)<>'string') then
      raise exception 'Only asset registrations with a category and status are accepted';
    end if;
    if length(item::text)>131072 or coalesce(item->>'id','') !~ '^[A-Z0-9][A-Z0-9_-]{0,63}$' then
      raise exception 'Invalid record ID or payload';
    end if;
    if nullif(trim(item->>'name'),'') is null then raise exception 'Name required'; end if;
    if not exists(select from atlas.place where company=c and id=item->>'location' and active and not deleted) then
      raise exception 'Select an active location';
    end if;
    if nullif(item->>'price','') is not null and (item->>'price') !~ '^[0-9]+([.][0-9]+)?$' then
      raise exception 'Invalid purchase price';
    end if;
    if nullif(item->>'purchaseDate','') is not null and
       ((item->>'purchaseDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or not isfinite((item->>'purchaseDate')::date)) then
      raise exception 'Invalid purchase date';
    end if;
    if nullif(item->>'stock','') is not null and not exists (
      select 1 from public.vehicles where company_id=c and id=item->>'stock'
    ) then raise exception 'Unknown inventory stock ID'; end if;
    insert into atlas.asset(company,id,location,vin,serial)
      values(c,item->>'id',item->>'location',nullif(upper(trim(item->>'vin')),''),nullif(upper(trim(item->>'serial')),''));
  end loop;
  n := 0;
  insert into atlas.event(company,revision,actor,payload)
    select c,expected+pos,u,payload from jsonb_array_elements(items) with ordinality a(payload,pos) order by pos;
  return atlas.run(c,expected,null);
exception
  when unique_violation then
    if n=0 then raise; end if;
    raise exception 'Row % has a duplicate asset ID, VIN or serial number', n+1;
  when others then
    if n=0 then raise; end if;
    raise exception 'Row % — %', n+1, sqlerrm using errcode=sqlstate;
end;
$$;
revoke execute on function atlas.import_assets(uuid,bigint,jsonb) from public,anon;
grant execute on function atlas.import_assets(uuid,bigint,jsonb) to authenticated;

create or replace function public.atlas_import_assets(p_company uuid, p_since bigint, p_assets jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select atlas.import_assets(p_company,p_since,p_assets)
$$;
revoke execute on function public.atlas_import_assets(uuid,bigint,jsonb) from public,anon;
grant execute on function public.atlas_import_assets(uuid,bigint,jsonb) to authenticated;
