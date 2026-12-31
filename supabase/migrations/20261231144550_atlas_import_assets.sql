-- Journal one normal registration per unit. atlas.run enforces membership,
-- inventory permissions, location status, identity uniqueness and revision locks.
create function public.atlas_import_assets(p_company uuid, p_since bigint, p_assets jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb;
  n integer := 0;
begin
  if p_since is null or p_since < 0 or jsonb_typeof(p_assets) is distinct from 'array'
     or jsonb_array_length(p_assets) not between 1 and 500 or octet_length(p_assets::text) > 3000000 then
    raise exception 'Provide 1 to 500 ATLAS assets in a single batch';
  end if;
  for item in select value from jsonb_array_elements(p_assets) loop
    n := n + 1;
    if item->>'kind' is distinct from 'asset' or nullif(trim(item->>'category'),'') is null
       or nullif(trim(item->>'status'),'') is null
       or exists(select from jsonb_each(item) f where jsonb_typeof(f.value)<>'string') then
      raise exception 'Only asset registrations with a category and status are accepted';
    end if;
    if nullif(item->>'price','') is not null and (item->>'price') !~ '^[0-9]+([.][0-9]+)?$' then
      raise exception 'Invalid purchase price';
    end if;
    if nullif(item->>'purchaseDate','') is not null and
       ((item->>'purchaseDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or not isfinite((item->>'purchaseDate')::date)) then
      raise exception 'Invalid purchase date';
    end if;
    perform atlas.run(p_company,p_since+n-1,item);
    if nullif(item->>'stock','') is not null and not exists (
      select 1 from public.vehicles where company_id=p_company and id=item->>'stock'
    ) then raise exception 'Unknown inventory stock ID'; end if;
  end loop;
  return atlas.run(p_company,p_since,null);
exception
  when unique_violation then
    raise exception 'Row % has a duplicate asset ID, VIN or serial number', n+1;
  when others then
    if n=0 then raise; end if;
    raise exception 'Row % — %', n+1, sqlerrm using errcode=sqlstate;
end;
$$;

revoke execute on function public.atlas_import_assets(uuid,bigint,jsonb) from public, anon;
grant execute on function public.atlas_import_assets(uuid,bigint,jsonb) to authenticated;
