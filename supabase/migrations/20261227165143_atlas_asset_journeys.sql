-- ATLAS: private projections enforce invariants. The immutable journal drives history.
create schema atlas;
revoke all on schema atlas from public, anon, authenticated;
create table atlas.workspace (
 company uuid primary key references public.companies(id),
 revision bigint not null default 0, approval boolean not null default true
);
create table atlas.place (
 company uuid references atlas.workspace, id text, parent text, active boolean not null,
 primary key(company,id), foreign key(company,parent) references atlas.place
);
create index atlas_parent on atlas.place(company,parent);
create table atlas.transfer (
 company uuid references atlas.workspace, id text, origin text not null, destination text not null,
 stage text not null, requires_approval boolean not null, primary key(company,id),
 foreign key(company,origin) references atlas.place, foreign key(company,destination) references atlas.place,
 check(origin <> destination)
);
create index atlas_origin on atlas.transfer(company,origin);
create index atlas_destination on atlas.transfer(company,destination);
create table atlas.asset (
 company uuid references atlas.workspace, id text, location text not null, reservation text,
 vin text, serial text, primary key(company,id), unique(company,vin), unique(company,serial),
 foreign key(company,location) references atlas.place, foreign key(company,reservation) references atlas.transfer
);
create index atlas_location on atlas.asset(company,location);
create index atlas_reserved on atlas.asset(company,reservation);
create table atlas.item (
 company uuid, movement text, asset text, primary key(company,movement,asset),
 foreign key(company,movement) references atlas.transfer, foreign key(company,asset) references atlas.asset
);
create index atlas_item_asset on atlas.item(company,asset);
create table atlas.audit (
 company uuid, id text, location text not null, closed boolean not null default false,
 primary key(company,id), foreign key(company,location) references atlas.place
);
create index atlas_audit_place on atlas.audit(company,location);
create table atlas.event (
 company uuid references atlas.workspace, revision bigint, actor uuid not null, recorded timestamptz not null default clock_timestamp(),
 payload jsonb not null, primary key(company,revision)
);
do $$
declare t text;
begin
 foreach t in array array['workspace','place','transfer','asset','item','audit','event'] loop
   execute format('alter table atlas.%I enable row level security',t);
   execute format('revoke all on atlas.%I from public, anon, authenticated',t);
 end loop;
end $$;

-- One writer per company. The version check rejects stale UI decisions, including retries.
create function atlas.run(c uuid, expected bigint, p jsonb) returns jsonb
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
   if not manager and (k in ('policy','correct') or (k='stage' and step in ('Approved','Rejected'))) then raise exception 'Manager required'; end if;
   if r='Logistics Manager' and k in ('place','asset','edit','category','custody') then raise exception 'Inventory permission required'; end if;
   insert into atlas.workspace(company) values(c) on conflict do nothing;
   select revision,approval into v,approval_required from atlas.workspace where company=c for update;
   if expected is distinct from v then raise exception 'Workspace changed. Refresh ATLAS before retrying.'; end if;
   if k in ('place','asset','edit','category','custody') and nullif(trim(p->>'name'),'') is null then raise exception 'Name required'; end if;
   if k in ('move','correct','issue','resolve','verify','custody') and nullif(trim(p->>'reason'),'') is null then raise exception 'Reason required'; end if;
   if k in ('move','check') then
     if exists(select from jsonb_array_elements(p->'ids') a where jsonb_typeof(a)<>'string') then raise exception 'Invalid asset ID'; end if;
     select array_agg(x order by x) into ids from jsonb_array_elements_text(p->'ids') x;
     if ids is null or cardinality(ids) <> (select count(*) from atlas.asset where company=c and id=any(ids)) then raise exception 'Missing or duplicate assets'; end if;
   end if;
   if k in ('asset','correct','audit','verify') and not exists(select from atlas.place where company=c and id=loc and active) then raise exception 'Select an active location'; end if;
   case k
   when 'place' then
     if nullif(p->>'maxDays','')::int not between 1 and 36500 or nullif(p->>'capacity','')::int<1 then raise exception 'Invalid capacity or stay limit'; end if;
     if coalesce(step,'') not in ('Active','Inactive','Archived') or nullif(trim(p->>'type'),'') is null then raise exception 'Location type and status required'; end if;
     if (nullif(p->>'lat','') is null) <> (nullif(p->>'lng','') is null) or abs(nullif(p->>'lat','')::numeric)>90 or abs(nullif(p->>'lng','')::numeric)>180 then raise exception 'Invalid coordinates'; end if;
     if exists(with recursive parents as (
       select id,parent from atlas.place where company=c and id=p->>'parent'
       union select a.id,a.parent from atlas.place a join parents b on a.id=b.parent where a.company=c
     ) select from parents where id=code) or code=p->>'parent' then raise exception 'Circular hierarchy'; end if;
     insert into atlas.place values(c,code,nullif(p->>'parent',''),step='Active')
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
     if not exists(select from atlas.place where company=c and id=dest and active) then raise exception 'Inactive destination'; end if;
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
     if step not in ('Rejected','Cancelled') and not exists(select from atlas.place where company=c and id=dest and active) then raise exception 'Inactive destination'; end if;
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
revoke all on function atlas.run(uuid,bigint,jsonb) from public,anon;
grant usage on schema atlas to authenticated;
grant execute on function atlas.run(uuid,bigint,jsonb) to authenticated;
create function public.atlas_sync(company uuid, since bigint, command jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
 select atlas.run(company,since,command)
$$;
revoke all on function public.atlas_sync(uuid,bigint,jsonb) from public,anon;
grant execute on function public.atlas_sync(uuid,bigint,jsonb) to authenticated;

-- Optional trusted provider ingress. No browser RPC can send a position.
create table atlas.observation (
 company uuid, asset text, source text not null check (length(trim(source)) between 1 and 120),
 observed timestamptz not null check (isfinite(observed) and observed <= now()),
 lat numeric not null check(lat between -90 and 90),
 lng numeric not null check(lng between -180 and 180),
 accuracy_m numeric check(accuracy_m between 0 and 10000000),
 received timestamptz not null default clock_timestamp(),
 primary key(company,asset,observed,source),
 foreign key(company,asset) references atlas.asset
);
alter table atlas.observation enable row level security;
revoke all on atlas.observation from public,anon,authenticated;
grant usage on schema atlas to service_role;
grant insert(company,asset,source,observed,lat,lng,accuracy_m) on atlas.observation to service_role;
create function atlas.positions(c uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not exists(
   select from public.profiles pr join public.company_memberships cm on cm.user_id=pr.id
   where pr.id=auth.uid() and cm.company_id=c and cm.status='Active'
     and pr.role in ('CEO','Company Manager','Inventory Manager','Logistics Manager')
 ) then raise exception 'ATLAS access denied'; end if;
 return (select coalesce(jsonb_object_agg(asset,to_jsonb(x)),'{}'::jsonb)
   from (select distinct on (asset) asset,source,observed,lat,lng,accuracy_m
     from atlas.observation where company=c order by asset,observed desc,received desc) x);
end $$;
revoke all on function atlas.positions(uuid) from public,anon;
grant execute on function atlas.positions(uuid) to authenticated;
create function public.atlas_positions(company uuid) returns jsonb language sql security invoker set search_path='' as $$
 select atlas.positions(company)
$$;
revoke all on function public.atlas_positions(uuid) from public,anon;
grant execute on function public.atlas_positions(uuid) to authenticated;
