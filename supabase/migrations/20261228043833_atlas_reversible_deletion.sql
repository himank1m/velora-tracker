-- Preserve identifiers, movement references and QR history. Use the existing workspace lock.
alter table atlas.asset add column deleted boolean not null default false;
alter table atlas.place add column deleted boolean not null default false;

create or replace function atlas.run(c uuid, expected bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 u uuid := auth.uid(); r text; manager boolean; v bigint; approval_required boolean;
 k text := p->>'kind'; code text := p->>'id'; loc text := p->>'location';
 src text := p->>'origin'; dest text := p->>'destination'; step text := p->>'status';
 previous text; must_approve boolean; ids text[]; result jsonb;
begin
 select pr.role into r from public.profiles pr join public.company_memberships cm on cm.user_id=pr.id
 where pr.id=u and cm.company_id=c and cm.status='Active';
 if u is null or r is null or r not in ('CEO','Company Manager','Inventory Manager','Logistics Manager') then
   raise exception 'ATLAS access denied'; end if;
 manager := r in ('CEO','Company Manager');
 if p is not null then
   if jsonb_typeof(p)<>'object' or length(p::text)>131072 or code is null or code !~ '^[A-Z0-9][A-Z0-9_-]{0,63}$' then raise exception 'Invalid record ID or payload'; end if;
   -- Only allow simple field values. Do not let a malformed command poison journal replay.
   if exists(select from jsonb_each(p) j where jsonb_typeof(j.value) <> 'string'
        and not (j.key in ('confirmed','approval') and jsonb_typeof(j.value)='boolean')
        and not (j.key='days' and jsonb_typeof(j.value)='number')
        and not (j.key='ids' and k in ('move','check') and jsonb_typeof(j.value)='array'))
      or coalesce(jsonb_typeof(p->'id'),'') <> 'string' then raise exception 'Invalid field type'; end if;
   if not manager and (k in ('policy','correct','deleteAsset','restoreAsset','deletePlace','restorePlace') or (k='stage' and step in ('Approved','Rejected'))) then raise exception 'Manager required'; end if;
   if r='Logistics Manager' and k in ('place','asset','edit','category','custody') then raise exception 'Inventory permission required'; end if;
   insert into atlas.workspace(company) values(c) on conflict do nothing;
   select revision,approval into v,approval_required from atlas.workspace where company=c for update;
   if expected is distinct from v then raise exception 'Workspace changed. Refresh ATLAS before retrying.'; end if;
   if k in ('place','asset','edit','category','custody') and nullif(trim(p->>'name'),'') is null then raise exception 'Name required'; end if;
   if k in ('move','correct','issue','resolve','verify','custody') and nullif(trim(p->>'reason'),'') is null then raise exception 'Reason required'; end if;
   if k in ('move','check') then
     if exists(select from jsonb_array_elements(p->'ids') a where jsonb_typeof(a)<>'string') then raise exception 'Invalid asset ID'; end if;
     select array_agg(x order by x) into ids from jsonb_array_elements_text(p->'ids') x;
     if ids is null or cardinality(ids) <> (select count(*) from atlas.asset where company=c and id=any(ids) and not deleted) then raise exception 'Missing or duplicate assets'; end if;
   end if;
   if k in ('asset','correct','audit','verify') and not exists(select from atlas.place where company=c and id=loc and active and not deleted) then raise exception 'Select an active location'; end if;
   if k in ('deleteAsset','restoreAsset','deletePlace','restorePlace') then
     if p->'confirmed' is distinct from 'true'::jsonb then raise exception 'Confirmation required'; end if;
     p:=jsonb_build_object('kind',k,'id',code,'confirmed',true);
   end if;
   if k in ('edit','correct','verify','custody','issue','ack','resolve') and exists(
     select from atlas.asset where company=c and id=code and deleted
   ) then raise exception 'Restore this asset first'; end if;
   case k
   when 'deleteAsset','restoreAsset' then
     select location into loc from atlas.asset where company=c and id=code and deleted=(k='restoreAsset');
     if not found then raise exception 'Asset missing or already changed'; end if;
     if exists(select from atlas.asset where company=c and id=code and reservation is not null)
       then raise exception 'Finish or cancel the active movement first'; end if;
     if exists(select from atlas.audit a where a.company=c and not a.closed and (
       a.location=loc or exists(
         select from atlas.event e join atlas.event start_event on start_event.company=c
           and start_event.payload->>'kind'='audit' and start_event.payload->>'id'=a.id and e.revision>start_event.revision
         left join atlas.transfer t on t.company=c and t.id=e.payload->>'id' and e.payload->>'kind'='stage'
         where e.company=c and (
           (e.payload->>'kind'='check' and e.payload->>'id'=a.id and e.payload->'ids' ? code)
           or (e.payload->>'kind'='correct' and e.payload->>'id'=code and e.payload->>'origin'=a.location)
           or (t.origin=a.location and e.payload->>'status'='Completed' and exists(
             select from atlas.item i where i.company=c and i.movement=t.id and i.asset=code))
         )
       ))) then raise exception 'Close the related audit first'; end if;
     if k='restoreAsset' and exists(select from atlas.place where company=c and id=loc and deleted)
       then raise exception 'Restore the recorded location first'; end if;
     update atlas.asset set deleted=(k='deleteAsset') where company=c and id=code;
   when 'deletePlace','restorePlace' then
     select parent into loc from atlas.place where company=c and id=code and deleted=(k='restorePlace');
     if not found then raise exception 'Location missing or already changed'; end if;
     if k='restorePlace' and exists(select from atlas.place where company=c and id=loc and deleted)
       then raise exception 'Restore the parent location first'; end if;
     if exists(select from atlas.place where company=c and parent=code and not deleted)
       then raise exception 'Move or delete sub-locations first'; end if;
     if exists(select from atlas.asset where company=c and location=code and not deleted)
       then raise exception 'Move or delete assets at this location first'; end if;
     if exists(select from atlas.audit where company=c and location=code and not closed)
       then raise exception 'Close the related audit first'; end if;
     if exists(select from atlas.transfer where company=c and code in (origin,destination) and stage not in ('Completed','Rejected','Cancelled'))
       then raise exception 'Finish or cancel the active movement first'; end if;
     update atlas.place set deleted=(k='deletePlace') where company=c and id=code;
   when 'place' then
     if exists(select from atlas.place where company=c and id in (code,p->>'parent') and deleted)
       then raise exception 'Restore the deleted location first'; end if;
     if nullif(p->>'maxDays','')::int not between 1 and 36500 or nullif(p->>'capacity','')::int<1 then raise exception 'Invalid capacity or stay limit'; end if;
     if coalesce(step,'') not in ('Active','Inactive','Archived') or nullif(trim(p->>'type'),'') is null then raise exception 'Location type and status required'; end if;
     if (nullif(p->>'lat','') is null) <> (nullif(p->>'lng','') is null) or abs(nullif(p->>'lat','')::numeric)>90 or abs(nullif(p->>'lng','')::numeric)>180 then raise exception 'Invalid coordinates'; end if;
     if exists(with recursive parents as (
       select id,parent from atlas.place where company=c and id=p->>'parent'
       union select a.id,a.parent from atlas.place a join parents b on a.id=b.parent where a.company=c
     ) select from parents where id=code) or code=p->>'parent' then raise exception 'Circular hierarchy'; end if;
     insert into atlas.place(company,id,parent,active) values(c,code,nullif(p->>'parent',''),step='Active')
       on conflict(company,id) do update set parent=excluded.parent,active=excluded.active;
   when 'category' then
     if jsonb_typeof(p->'fields') is distinct from 'string' then raise exception 'Invalid fields'; end if;
   when 'policy' then
     if jsonb_typeof(p->'approval') is distinct from 'boolean' or (p->>'days')::int not between 1 and 36500 or (p->>'days') is null then raise exception 'Invalid verification interval'; end if;
     update atlas.workspace set approval=(p->>'approval')::boolean where company=c;
   when 'asset' then
     insert into atlas.asset(company,id,location,vin,serial) values(c,code,loc,nullif(upper(trim(p->>'vin')),''),nullif(upper(trim(p->>'serial')),''));
   when 'edit' then
     update atlas.asset set vin=nullif(upper(trim(p->>'vin')),''),serial=nullif(upper(trim(p->>'serial')),'') where company=c and id=code;
     if not found then raise exception 'Unknown asset'; end if;
   when 'move' then
     if coalesce(step,'') not in ('Draft','Requested','Awaiting approval') then raise exception 'Invalid initial stage'; end if;
     if not exists(select from atlas.place where company=c and id=dest and active and not deleted) then raise exception 'Inactive destination'; end if;
     if nullif(p->>'eta','') is not null and not isfinite((p->>'eta')::timestamptz) then raise exception 'Invalid ETA'; end if;
     if exists(select from atlas.asset where company=c and id=any(ids) and (location is distinct from src or reservation is not null)) then raise exception 'Conflicting transfer or invalid origin'; end if;
     insert into atlas.transfer values(c,code,src,dest,step,approval_required);
     insert into atlas.item select c,code,x from unnest(ids) x;
     update atlas.asset set reservation=code where company=c and id=any(ids);
     p:=p || jsonb_build_object('approval',approval_required);
   when 'stage' then
     select stage,requires_approval into previous,must_approve from atlas.transfer where company=c and id=code;
     if not found or previous in ('Completed','Rejected','Cancelled') or step is null or not (
       step='Cancelled' and previous not in ('Dispatched','In transit','Arrived','Received')
       or previous='Draft' and step='Requested'
       or previous='Requested' and step='Awaiting approval'
       or previous in ('Requested','Awaiting approval') and step in ('Approved','Rejected')
       or (previous='Approved' or (previous='Requested' and not must_approve)) and step in ('Ready for dispatch','Dispatched')
       or previous='Ready for dispatch' and step='Dispatched'
       or previous='Dispatched' and step='In transit'
       or previous in ('Dispatched','In transit') and step='Arrived'
       or previous in ('Dispatched','In transit','Arrived') and step='Received'
       or previous='Received' and step='Completed'
     ) then raise exception 'Invalid or duplicate transition'; end if;
     select origin,destination into src,dest from atlas.transfer where company=c and id=code;
     if step not in ('Rejected','Cancelled') and not exists(select from atlas.place where company=c and id=dest and active and not deleted) then raise exception 'Inactive destination'; end if;
     if step='Completed' and p->'confirmed' is distinct from 'true'::jsonb then raise exception 'Confirm location change'; end if;
     if step in ('Completed','Rejected','Cancelled') then
       if exists(select from atlas.item i join atlas.asset a on a.company=i.company and a.id=i.asset where i.company=c and i.movement=code and (a.location<>src or a.reservation is distinct from code)) then raise exception 'Reservation changed'; end if;
       update atlas.asset set reservation=null,location=case when step='Completed' then dest else location end where company=c and reservation=code;
     end if;
     update atlas.transfer set stage=step where company=c and id=code;
   when 'correct' then
     if p->'confirmed' is distinct from 'true'::jsonb then raise exception 'Confirmation required'; end if;
     update atlas.asset set location=loc where company=c and id=code and reservation is null and location=src and location<>loc;
     if not found then raise exception 'Invalid correction or asset reserved'; end if;
   when 'audit' then
     insert into atlas.audit(company,id,location) values(c,code,loc);
   when 'check' then
     if not exists(select from atlas.audit where company=c and id=code and not closed) then raise exception 'Audit closed or missing'; end if;
   when 'close' then
     update atlas.audit set closed=true where company=c and id=code and not closed;
     if not found then raise exception 'Audit closed or missing'; end if;
   when 'verify','custody','ack','issue' then
     if not exists(select from atlas.asset where company=c and id=code) then raise exception 'Unknown asset'; end if;
   when 'resolve' then
     if coalesce(step,'') not in ('Acknowledged','Investigating','Resolved') or nullif(p->>'issue','') is null then raise exception 'Invalid resolution'; end if;
   else raise exception 'Unknown operation';
   end case;
   update atlas.workspace set revision=v+1 where company=c;
   insert into atlas.event(company,revision,actor,payload) values(c,v+1,u,p);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('seq',revision,'actor',actor,'at',recorded,'data',payload) order by revision),'[]'::jsonb)
 into result from atlas.event where company=c and revision>coalesce(expected,0);
 return result;
end $$;

create or replace function atlas.employee_journey(c uuid, unit text)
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
      (payload->>'kind' in ('asset','deleteAsset','restoreAsset','edit','verify','custody','ack','issue','resolve','correct') and payload->>'id'=unit)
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

-- Keep serial history linked to completed shipments.
create or replace function synchrony.asset_event() returns trigger language plpgsql security definer set search_path='' as $$
declare p jsonb:=new.payload;
begin
 if p->>'kind' in ('asset','edit','correct','verify','custody','deleteAsset','restoreAsset') then
  perform synchrony.emit(new.company,'units',p->>'id',jsonb_strip_nulls(jsonb_build_object(
   'operation',p->>'kind','name',p->>'name','stock',p->>'stock','location',p->>'location','status',p->>'status')),new.actor);
 end if;
 return null;
end $$;
revoke all on function synchrony.asset_event() from public,anon,authenticated;
