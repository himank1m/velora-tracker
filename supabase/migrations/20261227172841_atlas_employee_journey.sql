-- Read a single asset through a verified company employee account.
-- Keep general inventory, document storage, tracker data and commands separately authorized.
create function atlas.employee_journey(c uuid, unit text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not exists (
    select 1 from public.company_memberships cm
    join auth.users u on u.id=cm.user_id
    where cm.company_id=c and cm.status='Active' and cm.user_id=auth.uid() and (
      exists (select from public.profiles p where p.id=u.id and p.role in
        ('CEO','Company Manager','Inventory Manager','Logistics Manager'))
      or (u.email_confirmed_at is not null and nullif(trim(u.email),'') is not null and exists (
        select from public.employees e where e.company_id=c and e.status='Active'
          and lower(trim(e.email))=lower(u.email)
      ))
    )
  ) then raise exception 'Employee access denied'; end if;

  with recursive selected as (
    select revision,actor,recorded,payload from atlas.event ev
    where company=c and (
      (payload->>'kind' in ('asset','edit','verify','custody','ack','issue','resolve','correct') and payload->>'id'=unit)
      or (payload->>'kind' in ('move','stage') and exists (
        select from atlas.item i where i.company=c and i.asset=unit and i.movement=ev.payload->>'id'))
      or (payload->>'kind'='check' and (payload->'ids') ? unit)
    )
  ), related as (
    select * from selected
    union all
    select revision,actor,recorded,payload from atlas.event where company=c and payload->>'kind' in ('audit','close')
      and payload->>'id' in (select payload->>'id' from selected where payload->>'kind'='check')
  ), sites(id) as (
    select p.id from atlas.place p where p.company=c and exists (
      select from related where p.id in (payload->>'location',payload->>'origin',payload->>'destination'))
    union
    select p.parent from atlas.place p join sites s on p.id=s.id where p.company=c and p.parent is not null
  ), records as (
    select revision,actor,recorded,
      case when payload->>'kind' in ('move','check') then jsonb_set(payload,'{ids}',jsonb_build_array(unit))
           else payload end as data from related
    union all
    (select distinct on (payload->>'id') revision,actor,recorded,
       jsonb_build_object('kind','place','id',payload->>'id','name',payload->>'name','parent',payload->>'parent')
     from atlas.event where company=c and payload->>'kind'='place' and payload->>'id' in (select id from sites)
     order by payload->>'id',revision desc)
  )
  select coalesce(jsonb_agg(jsonb_build_object('seq',revision,'actor',actor,'at',recorded,'data',data)
    order by revision),'[]'::jsonb) into result from records;
  return result;
end $$;
revoke all on function atlas.employee_journey(uuid,text) from public,anon;
grant execute on function atlas.employee_journey(uuid,text) to authenticated;

create function public.atlas_employee_journey(company uuid, asset_id text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select atlas.employee_journey(company,asset_id)
$$;
revoke all on function public.atlas_employee_journey(uuid,text) from public,anon;
grant execute on function public.atlas_employee_journey(uuid,text) to authenticated;
