create or replace function synchrony.visible(k text,d jsonb,r text) returns jsonb language sql immutable set search_path='' as $$
 select case when d is null then null when r in ('CEO','Company Manager') then d
  when k='task' and d->>'department'<>all(case r when 'Inventory Manager' then array['Inventory','Procurement']
    when 'Logistics Manager' then array['Shipment','Freight','Customs'] else array['Finance'] end) then null
  when r='Finance Manager' and k='units' then null
  when r='Finance Manager' and k='transfers' then d-'ids'
  when r='Finance Manager' then d
  when k='finance_records' then null
  when k='customers' then jsonb_build_object('active',d->'active')
  when k='task' and d->>'department'='Freight' and d->>'input' like '%₹%' then d-'input'
  else (case when k='plan' then d||jsonb_build_object('has_estimate',coalesce(d->>'estimate','')<>'')
    when k='shipments' then d||jsonb_build_object('has_freight',coalesce((d->>'freight_cost')::numeric,0)>0) else d end) - array['purchase_cost','selling_price','notes','customer_name','payment','freight_cost','estimate','amount','customer','reason','delay_reason'] end
$$;

-- Use the existing global inbox. Only privileged projection code can publish action rows.
alter table public.system_notifications
 add column action_key text, add column action_info jsonb,
 add column changed_at timestamptz not null default now(),
 add column dismissed_at timestamptz,
 add column edition uuid not null default gen_random_uuid(),
 add constraint synchrony_address check (action_key is null or
   (recipient_id is not null and company_id is not null and action_info is not null));
create unique index synchrony_one_delivery on public.system_notifications(company_id,recipient_id,action_key) where action_key is not null;
create index synchrony_recipient_time on public.system_notifications(company_id,recipient_id,changed_at desc);
-- Older permissive policies include managers and former members. Action rows use scoped RPCs only.
create policy synchrony_internal on public.system_notifications as restrictive
 for all to authenticated,anon using (action_key is null) with check (action_key is null);

create table synchrony.delivery(
 company uuid primary key references public.companies(id) on delete cascade,
 processed bigint not null, run_day date not null, audience jsonb not null, finished timestamptz not null default now()
);
create table synchrony.preference(
 company uuid references public.companies(id) on delete cascade,
 recipient uuid references auth.users(id) on delete cascade,
 recommendations boolean not null default true,
 primary key(company,recipient)
);
alter table synchrony.delivery enable row level security;
alter table synchrony.preference enable row level security;
revoke all on synchrony.delivery,synchrony.preference from public,authenticated,anon;

-- Only a unique active employee match to a confirmed login can override role delivery.
create function synchrony.audience(c uuid) returns jsonb language sql stable set search_path='' as $$
 with matched as (
  select m.user_id,p.role,e.id::text employee, count(e.id) over(partition by m.user_id) as staff_count,
    count(e.id) over(partition by e.id) as login_count
  from public.company_memberships m join public.profiles p on p.id=m.user_id
  join auth.users u on u.id=m.user_id
  left join public.employees e on e.company_id=c and e.status='Active' and u.email_confirmed_at is not null
   and nullif(lower(trim(e.email)),'')=lower(trim(u.email))
  where m.company_id=c and m.status='Active' and p.role in ('CEO','Company Manager','Finance Manager','Inventory Manager','Logistics Manager')
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',user_id,'role',role,'employee',employee) order by user_id),'[]'::jsonb)
 from (select distinct user_id,role,case when staff_count=1 and login_count=1 then employee end as employee from matched) a
$$;
revoke all on function synchrony.audience(uuid) from public,anon,authenticated;

create function synchrony.guard_assignment() returns trigger language plpgsql security definer set search_path='' as $$
declare team text:=new.data->>'department'; staff text:=nullif(new.data->>'owner',''); required_role text;
begin
 if new.kind<>'task' then return new; end if;
 required_role:=case when team='Finance' then 'Finance Manager'
   when team in ('Inventory','Procurement') then 'Inventory Manager'
   when team in ('Shipment','Freight','Customs') then 'Logistics Manager' else 'Company Manager' end;
 if staff is not null and not exists(select from jsonb_array_elements(synchrony.audience(new.company)) person
  where person->>'employee'=staff and person->>'role' in (required_role,'CEO','Company Manager')) then
  raise exception 'Select an active employee with a verified login and the required department permission';
 end if;
 if not exists(select from public.profiles where id=auth.uid() and role in ('Company Manager','CEO')) and exists(
   select from (select data->>'owner' owner from synchrony.event where company=new.company and kind='task'
     and ref=new.ref and data->>'department'=team and data->>'step'=new.data->>'step' and data?'owner' order by seq desc limit 1) last_owner
   where nullif(owner,'') is not null and not exists(select from jsonb_array_elements(synchrony.audience(new.company)) person
     where person->>'employee'=owner and person->>'id'=auth.uid()::text)
 ) then raise exception 'Assigned to another employee'; end if;
 return new;
end $$;
revoke all on function synchrony.guard_assignment() from public,anon,authenticated;
create trigger synchrony_guard_assignment before insert on synchrony.event for each row when (new.kind='task') execute function synchrony.guard_assignment();

-- Catalogue records carry typed changes. The existing role-filtered replay stays compatible.
create function synchrony.asset_event() returns trigger language plpgsql security definer set search_path='' as $$
declare p jsonb:=new.payload;
begin
 if p->>'kind' in ('asset','edit','correct','verify','custody') then
  perform synchrony.emit(new.company,'units',p->>'id',jsonb_strip_nulls(jsonb_build_object(
   'operation',p->>'kind','name',p->>'name','stock',p->>'stock','location',p->>'location','status',p->>'status')),new.actor);
 end if;
 return null;
end $$;
revoke all on function synchrony.asset_event() from public,anon,authenticated;
create trigger synchrony_asset after insert on atlas.event for each row execute function synchrony.asset_event();
do $$
declare e record;
begin
 for e in select company,payload p,actor,recorded from atlas.event where payload->>'kind' in ('asset','edit','correct','verify','custody')
 order by company,revision loop
  perform synchrony.emit(e.company,'units',e.p->>'id',jsonb_strip_nulls(jsonb_build_object('baseline',true,'recorded',e.recorded,
   'operation',e.p->>'kind','name',e.p->>'name','stock',e.p->>'stock','location',e.p->>'location','status',e.p->>'status')),e.actor);
 end loop;
end $$;

-- Browser operations are limited to the caller. Clients cannot supply a recipient, message, or workflow state.
create function synchrony.inbox(c uuid, change jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); r text; roster jsonb; n bigint; dirty boolean; items jsonb; mode text:=change->>'mode';
begin
 roster:=synchrony.audience(c);
 select person->>'role' into r from jsonb_array_elements(roster) person where person->>'id'=u::text;
 if r is null then raise exception 'Access denied'; end if;
 select coalesce((select rev from synchrony.clock where company=c),0) into n;
 dirty:=not exists(select from synchrony.delivery where company=c and processed=n and run_day=current_date and audience=roster);
 if mode='preference' then
  insert into synchrony.preference values(c,u,(change->>'recommendations')::boolean)
  on conflict(company,recipient) do update set recommendations=excluded.recommendations;
 elsif change is not null then
  if dirty or mode not in ('read','unread','dismiss','restore') or mode is null then raise exception 'Refresh notifications'; end if;
  update public.system_notifications set
    read_at=case when mode='unread' then null else now() end,
    dismissed_at=case when mode='dismiss' then now() when mode='restore' then null else dismissed_at end,
    edition=gen_random_uuid()
  where company_id=c and recipient_id=u and action_key is not null and action_info->>'role'=r
    and id=(change->>'id')::uuid and edition=(change->>'edition')::uuid and resolved_at is null
    and (mode<>'dismiss' or action_info->>'strength'='Recommended' and severity not in ('Critical','High'));
  if not found then raise exception 'Notification changed or cannot be dismissed'; end if;
 end if;
 select coalesce(jsonb_agg(to_jsonb(t) order by t.changed_at desc),'[]'::jsonb) into items from (
   select id,action_key,action_info,changed_at,created_at,resolved_at,read_at,dismissed_at,edition,title,message,severity,
    linked_module,linked_record_id,notification_type
   from public.system_notifications where company_id=c and recipient_id=u
     and ((action_key is null) or (not dirty and action_info->>'role'=r))
   order by (resolved_at is null) desc,changed_at desc
 ) t;
 return jsonb_build_object('dirty',dirty,'items',items,'recommendations',coalesce((select recommendations from synchrony.preference where company=c and recipient=u),true),
   'staff',case when r in ('CEO','Company Manager') then (select jsonb_object_agg(x->>'employee',x->>'role') from jsonb_array_elements(roster) x where x->>'employee' is not null) end,
   'employee',(select x->>'employee' from jsonb_array_elements(roster) x where x->>'id'=u::text));
end $$;
create function public.synchrony_inbox(company uuid,command jsonb default null) returns jsonb language sql security invoker set search_path='' as $$
 select synchrony.inbox(company,command)
$$;
revoke all on function synchrony.inbox(uuid,jsonb),public.synchrony_inbox(uuid,jsonb) from public,anon;
grant execute on function synchrony.inbox(uuid,jsonb),public.synchrony_inbox(uuid,jsonb) to authenticated;
-- Worker-only API. Commits compare the audience and revision again after JS evaluation.
create function synchrony.deliver(c uuid, req jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare n bigint; people jsonb; first_seq bigint:=coalesce((req->>'after')::bigint,0); page jsonb;
begin
 select coalesce((select rev from synchrony.clock where company=c),0) into n;
 people:=synchrony.audience(c);
 if not exists(select from jsonb_array_elements(people) p where p->>'id'=req->>'caller') then raise exception 'Access denied'; end if;
 if not (req?'rows') then
  if first_seq=0 and exists(select from synchrony.delivery where company=c and processed=n and run_day=current_date and audience=people) then
   return '{"clean":true}'::jsonb;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('seq',seq,'kind',kind,'ref',ref,'data',data,'actor',actor,'at',at) order by seq),'[]'::jsonb)
   into page from synchrony.event where company=c and seq>first_seq and seq<=least(first_seq+500,n);
  return jsonb_build_object('events',page,'revision',n,'people',people,'day',current_date);
 end if;
 insert into synchrony.clock(company) values(c) on conflict do nothing;
 select rev into n from synchrony.clock where company=c for update;
 if n is distinct from (req->>'revision')::bigint or people is distinct from req->'people' or current_date is distinct from (req->>'day')::date then
  raise exception 'Delivery changed. Retry from the journal'; end if;
 if exists(select from synchrony.delivery where company=c and processed=n and run_day=current_date and audience=people) then
  return '{"clean":true}'::jsonb;
 end if;
 if jsonb_typeof(req->'rows') is distinct from 'array' then raise exception 'Invalid action batch'; end if;
 insert into public.system_notifications as dest(company_id,recipient_id,notification_type,severity,title,message,linked_module,linked_record_id,action_key,action_info)
 select c,(x->>'recipient')::uuid,'Synchrony',x->>'severity',x->>'title',x->>'message',x->>'module',x->>'record',x->>'key',x->'info'
 from jsonb_array_elements(req->'rows') x
 where exists(select from jsonb_array_elements(people) p where p->>'id'=x->>'recipient' and p->>'role'=x->'info'->>'role')
 on conflict(company_id,recipient_id,action_key) where action_key is not null do update set
  severity=excluded.severity,title=excluded.title,message=excluded.message,linked_module=excluded.linked_module,linked_record_id=excluded.linked_record_id,
  action_info=excluded.action_info,changed_at=now(),read_at=null,dismissed_at=null,resolved_at=null,edition=gen_random_uuid()
 where (dest.action_info-array['source','sourceType']) is distinct from (excluded.action_info-array['source','sourceType']) or dest.severity<>excluded.severity or dest.title<>excluded.title
  or dest.message<>excluded.message or dest.resolved_at is not null or dest.linked_record_id is distinct from excluded.linked_record_id;
 with active as (select x->>'key' k,(x->>'recipient')::uuid person from jsonb_array_elements(req->'rows') x)
 update public.system_notifications d set resolved_at=now(),changed_at=now(),edition=gen_random_uuid(),
   action_info=jsonb_set(d.action_info,'{state}',coalesce(req->'closed'->d.action_key,req->'closed'->(d.action_info->>'journey'),'"No longer required"'::jsonb))
 where d.company_id=c and d.action_key is not null and d.resolved_at is null
   and not exists(select from active a where a.k=d.action_key and a.person=d.recipient_id);
 insert into synchrony.delivery values(c,n,current_date,people,now()) on conflict(company) do update
   set processed=n,run_day=current_date,audience=people,finished=now();
 return jsonb_build_object('revision',n);
end $$;
create function public.synchrony_delivery(company uuid,request jsonb) returns jsonb language sql security invoker set search_path='' as $$
 select synchrony.deliver(company,request)
$$;
revoke all on function synchrony.deliver(uuid,jsonb),public.synchrony_delivery(uuid,jsonb) from public,anon,authenticated;
grant usage on schema synchrony to service_role;
grant execute on function synchrony.deliver(uuid,jsonb),public.synchrony_delivery(uuid,jsonb) to service_role;
