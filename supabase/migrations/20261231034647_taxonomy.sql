-- TAXONOMY. Private history, company-scoped commands and server-priced documents.
create schema taxon;
revoke all on schema taxon from public,anon,authenticated;
grant usage on schema taxon to authenticated;

create table taxon.entry (
 id uuid primary key default gen_random_uuid(),
 company uuid not null references public.companies(id),
 branch text not null, kind text not null, market text not null,
 ref text not null, version integer not null, starts date not null, ends date,
 state text not null default 'Pending' check(state in ('Pending','Verified','Approved','Rejected')),
 body jsonb not null, maker uuid not null, verified_by uuid, verified_on date, approved_by uuid,
 changed timestamptz not null default clock_timestamp(),
 unique(company,branch,kind,market,ref,version), check(ends is null or starts<=ends)
);
create unique index taxon_pending on taxon.entry(company,branch,kind,market,ref) where state in ('Pending','Verified');
create index taxon_lookup on taxon.entry(company,kind,market,branch,ref text_pattern_ops,starts desc) where state='Approved';
create index taxon_recent on taxon.entry(company,kind,changed desc,id);
create index taxon_rules on taxon.entry(company,branch,market,(body->>'treatment'),(body->>'jurisdiction'),starts) where kind='rule' and state='Approved';
create index taxon_search on taxon.entry using gin(to_tsvector('simple',body)) where kind in ('item','code');
create index taxon_parent on taxon.entry(company,market,(body->>'parent')) where kind='code';
create index taxon_prefix on taxon.entry(company,market,(body->>'code') text_pattern_ops) where kind='code';
create table taxon.event(
 id bigint generated always as identity primary key, company uuid not null, branch text not null,
 actor uuid not null, action text not null, target text not null, detail jsonb, at timestamptz not null default clock_timestamp()
);
create index taxon_events on taxon.event(company,branch,id desc);
create table taxon.document(
 id uuid primary key default gen_random_uuid(), company uuid not null, branch text not null,
 kind text not null, source text not null, snapshot jsonb not null, actor uuid not null,
 created timestamptz not null default clock_timestamp(),unique(company,kind,source)
);
create table taxon.issue(
 id uuid primary key default gen_random_uuid(), company uuid not null, branch text not null, ref text not null,
 reason text not null, actor uuid not null, resolution text, opened timestamptz default now(), unique(company,branch,ref)
);
alter table taxon.entry enable row level security;
alter table taxon.event enable row level security;
alter table taxon.document enable row level security;
alter table taxon.issue enable row level security;
create policy api_only on taxon.entry as restrictive for all using(false) with check(false);
create policy api_only on taxon.event as restrictive for all using(false) with check(false);
create policy api_only on taxon.document as restrictive for all using(false) with check(false);
create policy api_only on taxon.issue as restrictive for all using(false) with check(false);
revoke all on all tables in schema taxon from public,anon,authenticated;

create function taxon.actor(c uuid,b text,task text) returns text language plpgsql stable set search_path='' as $$
declare r text;
begin
 select p.role into r from public.profiles p join public.company_memberships m on m.user_id=p.id
 where m.company_id=c and m.status='Active' and p.id=auth.uid();
 if r in ('CEO','Company Manager') then return r; end if;
 if b in ('MAIN','*') and (
   (r in ('Finance Manager','Inventory Manager','Logistics Manager','Sales Executive') and task in ('view','issue'))
   or (r in ('Inventory Manager','Finance Manager') and task in ('item','profile','code','import'))
   or (r='Finance Manager' and task in ('rule','verify','fx','review'))
   or (r='Inventory Manager' and task='Purchase') or (r='Sales Executive' and task='Sale')
 ) then return r; end if;
 raise exception 'Taxonomy access denied for this company, branch or action' using errcode='42501';
end $$;

create function taxon.check(ok boolean,msg text) returns void language plpgsql immutable set search_path='' as $$
begin if ok is not true then raise exception '%',msg;end if;end $$;

create function taxon.framework(m text,t text,f text) returns boolean language sql immutable set search_path='' as $$
 select case t when 'Goods' then case m
   when 'IN' then f='HSN' when 'BR' then f='NCM' when 'AE' then f in ('HS','UAE tariff')
   when 'GB' then f='UK commodity' when 'US' then f in ('HS','HTSUS','US taxability') end
 when 'Service' then case m
   when 'IN' then f='SAC' when 'BR' then f in ('NBS','Local service')
   when 'AE' then f='UAE service' when 'GB' then f='UK service' when 'US' then f='US taxability' end end
$$;

create function taxon.live(c uuid,b text,k text,m text,key text,d date) returns taxon.entry
language sql stable set search_path='' as $$
 select e.* from taxon.entry e where e.company=c and e.branch=b and e.kind=k and e.market=m and e.ref=key
  and e.state='Approved' and e.starts<=d and (e.ends is null or e.ends>=d) order by e.starts desc limit 1
$$;

create function taxon.record(c uuid,b text,action text,target text,detail jsonb default null) returns void
language sql set search_path='' as $$
 insert into taxon.event(company,branch,actor,action,target,detail) values(c,b,auth.uid(),action,target,detail)
$$;

create function taxon.currency(v text) returns boolean language sql immutable set search_path='' as $$
 select v in ('INR','BRL','AED','GBP','USD')
$$;

create function taxon.validate(c uuid,b text,k text,m text,x jsonb,d date) returns text
language plpgsql set search_path='' as $$
declare
 ref text; f text:=x->>'framework'; t text:=x->>'type'; code text:=x->>'code'; a jsonb; z taxon.entry;
 names text[]:='{}'; sku text:=x->>'sku'; j text:=x->>'jurisdiction'; treatment text:=x->>'treatment';
begin
 perform taxon.check(k in ('code','item','profile','config','rule','fx') and m in ('IN','AE','BR','GB','US','*') and
    (k='item')=(m='*') and (b='*')=(k in ('code','item')) and (b='*' or b ~ '^[A-Z0-9_-]{1,20}$')
    and jsonb_typeof(x)='object' and length(x::text)<=10000 and d is not null,'Invalid record, region, branch or start date');
 perform taxon.check(not exists(select from jsonb_each(x) a(field,val)
   where jsonb_typeof(val) in ('object','array') and not (k='item' and field='markets' or k='rule' and field='components')),
   'Use text or numeric values for record fields');
 if k in ('code','rule','fx') then
   perform taxon.check(length(trim(x->>'authority'))>0 and length(trim(x->>'source'))>0 and
    (k='fx' or x->>'source' ~ '^https://[^ ]+$'),'Supply the authority and an official HTTPS source');
 end if;
 if k in ('item','profile') then perform taxon.check(sku ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$','Use a unique uppercase SKU'); end if;
 if k in ('code','item') then
   perform taxon.check(t in ('Goods','Service') and length(trim(x->>'description')) between 1 and 600,'Description and type are required');
 end if;
 if k in ('config','rule') then
   perform taxon.check(nullif(trim(j),'') is not null and nullif(trim(x->>'regime'),'') is not null,'Enter jurisdiction and regime');
 end if;
 if k='item' then
   perform taxon.check(nullif(trim(x->>'category'),'') is not null and jsonb_typeof(x->'markets')='array' and jsonb_array_length(x->'markets')>0
     and x->'markets' <@ '["IN","AE","BR","GB","US"]'::jsonb,'Choose category and markets');
   ref:=sku;
 elsif k='code' then
   perform taxon.check(taxon.framework(m,t,f) and code ~ '^[A-Z0-9][A-Z0-9./ -]{0,31}$' and
     case f when 'HSN' then code ~ '^([0-9]{2}){1,4}$' when 'SAC' then code ~ '^99([0-9]{2}){0,2}$'
      when 'NCM' then code ~ '^[0-9]{2,8}$' when 'UK commodity' then code ~ '^[0-9]{2,10}$'
      when 'HTSUS' then code ~ '^[0-9]{2,10}$' when 'HS' then code ~ '^([0-9]{2}){1,3}$' else true end,
      'Check the framework, code format and goods or service type');
   ref:=f||'/'||code;
   perform taxon.check((x->>'level')::int between 1 and 32,'Enter hierarchy level');
   if nullif(x->>'parent','') is not null then
     z:=taxon.live(c,'*','code',m,f||'/'||(x->>'parent'),d);
     perform taxon.check(z.id is not null and z.body->>'type'=t and z.ref<>ref and (z.body->>'level')::int < (x->>'level')::int,'Choose an approved parent at a higher level');
   end if;
 elsif k='profile' then
   z:=taxon.live(c,'*','item','*',sku,d);
   perform taxon.check(z.id is not null and (z.body->'markets') ? m and nullif(trim(treatment),'') is not null,'Approve the product for this market and specify its treatment');
   z:=taxon.live(c,'*','code',m,f||'/'||code,d);
   perform taxon.check(z.id is not null and z.body->>'type'=(taxon.live(c,'*','item','*',sku,d)).body->>'type','Select an approved classification matching the product type');
   ref:=sku;
 elsif k='config' then
   perform taxon.check(taxon.currency(x->>'base') and taxon.currency(x->>'display') and taxon.currency(x->>'currency')
     and coalesce(x->>'policy','Optional') in ('Optional','Required')
    and x->>'status' in ('Registered','Unregistered') and taxon.framework(m,'Goods',f) and x->>'precision' in ('0','1','2') and x->>'rounding' in ('Nearest','Down','Up')
    and nullif(trim(x->>'registration'),'') is not null,'Check currencies, registration, default framework and rounding policy');
   ref:='REGION';
 elsif k='fx' then
   perform taxon.check(taxon.currency(x->>'currency') and taxon.currency(x->>'base') and x->>'currency'<>x->>'base'
     and (x->>'rate') ~ '^[0-9]{1,8}(\.[0-9]{1,10})?$' and (x->>'rate')::numeric>0,'Enter a positive approved conversion rate');
   ref:=(x->>'currency')||'/'||(x->>'base');
 elsif k='rule' then
   perform taxon.check(nullif(trim(treatment),'') is not null and x->>'key' ~ '^[A-Z0-9_-]{1,48}$'
    and x->>'side' in ('Sale','Purchase') and x->>'flow' in ('Domestic','Import','Export')
    and x->>'mode' in ('Taxable','Reduced','Zero-rated','Exempt','Reverse charge','Outside scope')
    and x->>'buyer' in ('Registered','Unregistered','Exempt') and x->>'seller' in ('Registered','Unregistered')
    and x->>'sourcing' in ('Origin','Destination','Place of supply')
    and jsonb_typeof(x->'components')='array' and jsonb_array_length(x->'components')<=12,'Complete the applicability and treatment fields');
   for a in select value from jsonb_array_elements(x->'components') loop
     perform taxon.check(jsonb_typeof(a)='object' and jsonb_typeof(a->'name')='string' and a->>'name'=any(case m
       when 'IN' then array['CGST','SGST','UTGST','IGST','Cess']
       when 'BR' then array['ICMS','IPI','ISS','PIS','COFINS','IBS','CBS','IS']
       when 'AE' then array['VAT','Duty'] when 'GB' then array['VAT','Duty']
       when 'US' then array['State','Local','District','Use','Duty'] end)
       and not (a->>'name'=any(names)) and a->>'rate' ~ '^[0-9]{1,3}(\.[0-9]{1,6})?$'
       and (a->>'rate')::numeric>0 and coalesce(a->>'basis','Net') in ('Net','Compound'),'Invalid, duplicate or unsupported tax component');
     names:=array_append(names,a->>'name');
   end loop;
   perform taxon.check((cardinality(names)>0)=(x->>'mode' in ('Taxable','Reduced','Reverse charge')),'Enter components only for taxable or reverse-charge treatments');
   if m='IN' and cardinality(names)>0 then
     perform taxon.check((names @> array['IGST'] and not names && array['CGST','SGST','UTGST']) or
      (names @> array['CGST'] and (('SGST'=any(names))<>('UTGST'=any(names))) and not 'IGST'=any(names)),'Choose a consistent GST component set');
   end if;
   ref:=x->>'key';
 end if;
 return ref;
end $$;

create function taxon.change(c uuid,b text,op text,x jsonb) returns jsonb language plpgsql set search_path='' as $$
declare
 k text:=x->>'kind'; m text:=x->>'market'; key text; authrole text; d date; until_day date;
 r taxon.entry; prior taxon.entry; branch_key text;
begin
 if op='submit' then
   branch_key:=case when k in ('item','code') then '*' else b end;
   authrole:=taxon.actor(c,b,k);
   if k='item' then m:='*';end if;
   d:=(x->>'from')::date;until_day:=nullif(x->>'until','')::date;
   key:=taxon.validate(c,branch_key,k,m,x,d);
   select * into prior from taxon.entry e where e.company=c and e.branch=branch_key and e.kind=k
    and (e.market=m or k='config') and e.ref=key order by version desc limit 1;
   perform taxon.check(prior.id is null or (prior.id::text=x->>'previous' and prior.state in ('Rejected','Approved')),
    'Duplicate or stale record. Open its latest version to propose an update.');
   if k='profile' then
     x:=x||jsonb_build_object('codeId',(taxon.live(c,'*','code',m,(x->>'framework')||'/'||(x->>'code'),d)).id,
       'itemId',(taxon.live(c,'*','item','*',key,d)).id);
   end if;
   insert into taxon.entry(company,branch,kind,market,ref,version,starts,ends,body,maker)
    values(c,branch_key,k,m,key,coalesce(prior.version,0)+1,d,until_day,x-'previous',auth.uid()) returning * into r;
 else
   select * into r from taxon.entry e where e.id=(x->>'id')::uuid and e.company=c and e.branch in (b,'*') for update;
   perform taxon.check(r.id is not null,'Record unavailable');
   perform taxon.actor(c,b,case when op='verify' and r.kind<>'config' then 'verify' else 'approve' end);
   if op='reject' then
     perform taxon.check(r.state in ('Pending','Verified') and nullif(trim(x->>'reason'),'') is not null,'Provide the rejection reason');
     update taxon.entry set state='Rejected',changed=clock_timestamp() where id=r.id returning * into r;
   elsif op='verify' then
     perform taxon.check(r.state='Pending','Only pending records can be verified');
     perform taxon.validate(c,r.branch,r.kind,r.market,r.body,r.starts);
     update taxon.entry set state='Verified',verified_by=auth.uid(),verified_on=current_date,changed=clock_timestamp()
       where id=r.id returning * into r;
   elsif op='approve' then
     perform taxon.check(r.state='Verified','Verify before approval');
     perform taxon.validate(c,r.branch,r.kind,r.market,r.body,r.starts);
     if r.kind='config' then
        perform taxon.check(x->>'confirm'='ACTIVATE' and x->'preview'=taxon.impact(c,b,r.market,'',greatest(r.starts,current_date),r.body->>'regime'),
          'Preview the current regional impact and confirm activation');
     end if;
     select * into prior from taxon.entry e where e.company=c and e.branch=r.branch and e.kind=r.kind
       and (e.market=r.market or r.kind='config') and e.ref=r.ref and e.state='Approved' order by version desc limit 1;
     if found then
       perform taxon.check(r.starts>prior.starts,'A new version needs a later effective date');
       update taxon.entry set ends=least(ends,r.starts-1) where id=prior.id;
     end if;
     update taxon.entry set state='Approved',approved_by=auth.uid(),changed=clock_timestamp() where id=r.id returning * into r;
   else raise exception 'Invalid transition';end if;
 end if;
 perform taxon.record(c,r.branch,op,r.id::text,jsonb_build_object('ref',r.ref,'version',r.version,'kind',r.kind,'reason',x->>'reason'));
 return jsonb_build_object('id',r.id,'ref',r.ref,'state',r.state,'version',r.version);
end $$;

create function taxon.config(c uuid,b text,d date) returns taxon.entry language sql stable set search_path='' as $$
 select * from taxon.entry e where company=c and branch=b and kind='config' and state='Approved'
 and starts<=d and (ends is null or ends>=d) order by starts desc limit 1
$$;

-- Count eligible SKUs once. Profiles are pinned to the item and code versions reviewed.
create function taxon.coverage(c uuid,b text,m text,d date,category text default '',regime text default null) returns table(
 sku text, product text, class text, classification text, treatment text, problem text
) language sql stable set search_path='' as $$
 select i.ref, i.body->>'description',i.body->>'type',h.ref,p.body->>'treatment',
 case when p.id is null then 'Missing or expired profile'
  when h.id is null or h.id::text<>p.body->>'codeId' or i.id::text<>p.body->>'itemId' then 'Recheck classification version'
  when not exists (select 1 from taxon.entry z where z.company=c and z.branch=b and z.kind='rule' and z.market=m
     and z.state='Approved' and z.body->>'treatment'=p.body->>'treatment' and z.starts<=d and (z.ends is null or z.ends>=d)
     and (regime is null or z.body->>'regime'=regime)
     and (nullif(z.body->>'framework','') is null or z.body->>'framework'=h.body->>'framework'))
  then 'Missing approved tax rule' end
 from taxon.entry i
 left join taxon.entry p on p.company=c and p.branch=b and p.kind='profile' and p.market=m and p.ref=i.ref
    and p.state='Approved' and p.starts<=d and (p.ends is null or p.ends>=d)
 left join taxon.entry h on h.company=c and h.branch='*' and h.kind='code' and h.market=m
    and h.ref=(p.body->>'framework')||'/'||(p.body->>'code') and h.state='Approved' and h.starts<=d and (h.ends is null or h.ends>=d)
 where i.company=c and i.kind='item' and i.state='Approved' and i.starts<=d and (i.ends is null or i.ends>=d) and (i.body->'markets') ? m
 and (category='' or i.body->>'category'=category)
$$;

create function taxon.impact(c uuid,b text,m text,category text default '',on_day date default current_date,regime text default null) returns jsonb language sql stable set search_path='' as $$
 with eligible as (select * from taxon.coverage(c,b,m,on_day,category,coalesce(regime,
   (select body->>'regime' from taxon.config(c,b,on_day) where market=m)))),
 regs as (select * from taxon.entry e where e.company=c and e.branch in ('*',b) and (e.market=m or e.kind='item' and e.body->'markets' ? m)
  and (category='' or e.body->>'category'=category))
 select jsonb_build_object('goods',count(*) filter(where class='Goods'),'services',count(*) filter(where class='Service'),
 'classified',count(*) filter(where problem is null or problem='Missing approved tax rule'),
 'missing',count(*) filter(where problem is not null and problem<>'Missing approved tax rule'),
 'missingRules',count(*) filter(where problem='Missing approved tax rule'),
 'asOf',on_day,'regime',regime,
 'incompatible',(select count(*) from regs where kind='rule' and state='Approved' and starts<=on_day and (ends is null or ends>=on_day) and body->>'regime'<>regime),
 'verified',(select count(*) from regs where kind='code' and state in ('Verified','Approved') and (ends is null or ends>=current_date)),
 'pending',(select count(*) from regs where state in ('Pending','Verified')),
 'review',(select count(*) from regs where kind='rule' and (state in ('Pending','Verified') or state='Approved' and ends<current_date+30)),
 'conflicts',(select count(*) from taxon.issue where company=c and branch=b and resolution is null),
 'active',(taxon.config(c,b,current_date)).market,'registration',(taxon.config(c,b,current_date)).id is not null,
 'affected',(select coalesce(jsonb_agg(z),'[]') from (select * from eligible where problem is not null order by sku limit 20) z))
 from eligible
$$;

create function taxon.rounding(n numeric,p integer,policy text) returns numeric language sql immutable set search_path='' as $$
 select case policy when 'Up' then ceil(n*power(10::numeric,p))/power(10::numeric,p)
 when 'Down' then trunc(n,p) else round(n,p) end
$$;

create function taxon.determine(c uuid,b text,s jsonb) returns jsonb language plpgsql set search_path='' as $$
declare
 d date:=(s->>'date')::date; cfg taxon.entry:=taxon.config(c,b,d); m text:=cfg.market; settings jsonb:=cfg.body;
 currency text:=s->>'currency'; fx taxon.entry; multiplier numeric:=1; precision_n int:=(settings->>'precision')::int;
 policy text:=settings->>'rounding'; kind text:=s->>'side'; j text:=s->>'jurisdiction'; place text:=s->>'place';
 line jsonb; component jsonb; it taxon.entry; prof taxon.entry; cls taxon.entry; rule taxon.entry;
 qty numeric; price numeric; gross numeric:=0; subtotal numeric:=0; cut numeric:=books.amount(coalesce(s->>'discount','0'));
 part numeric; reduction numeric; base numeric; factor numeric; vat numeric; amount numeric; total numeric:=0; net numeric:=0; tax numeric:=0;
 components jsonb; output jsonb:='[]'; adjustment numeric; reverse_due numeric:=0; count_rules integer; identity_key text;
 local_seller text; local_buyer text; region text; result jsonb; fee numeric:=0; base_total numeric:=0; base_tax numeric:=0;
 display_rate taxon.entry; display_total numeric;
 ledger_fx taxon.entry; ledger_rate numeric:=1; ledger_total numeric:=0;
begin
 perform taxon.check(cfg.id is not null,'No approved regional configuration and registration for this branch and date');
 perform taxon.check(kind in ('Sale','Purchase') and s->>'pricing' in ('Inclusive','Exclusive') and taxon.currency(currency) and nullif(trim(j),'') is not null
   and nullif(trim(place),'') is not null and nullif(trim(s->>'location'),'') is not null and
   s->>'flow' in ('Domestic','Import','Export') and s->>'counterparty' in ('Registered','Unregistered','Exempt')
   and jsonb_typeof(s->'lines')='array' and jsonb_array_length(s->'lines') between 1 and 40
   and length(s::text)<=48000,'Complete transaction, party, location and line details');
 perform taxon.check(not exists(select from jsonb_each(s) a(field,val) where field<>'lines' and jsonb_typeof(val) in ('array','object')),
    'Invalid transaction field');
 if kind='Sale' then
   select name into identity_key from public.customers where company_id=c and id=s->>'party' and active is not false;
 else
   select supplier_name into identity_key from public.suppliers where company_id=c and id::text=s->>'party';
 end if;
 perform taxon.check(identity_key is not null,'Select an existing party in this company');
 if s->>'counterparty'<>'Unregistered' then
   perform taxon.check(nullif(trim(s->>'evidence'),'') is not null,'Record counterparty registration or exemption evidence');
 end if;
 local_seller:=case when kind='Sale' then settings->>'status' else s->>'counterparty' end;
 local_buyer:=case when kind='Purchase' then settings->>'status' else s->>'counterparty' end;
 if currency<>settings->>'base' then
   fx:=taxon.live(c,b,'fx',m,currency||'/'||(settings->>'base'),d);
   perform taxon.check(fx.id is not null,'Missing approved exchange rate on the transaction date');
   multiplier:=(fx.body->>'rate')::numeric;
 end if;
 -- Existing order reports and books are in INR. A separate direct rate is
 -- required for posting when the regional base is another currency.
 if currency<>'INR' then
   if settings->>'base'='INR' then ledger_fx:=fx;
   else ledger_fx:=taxon.live(c,b,'fx',m,currency||'/INR',d); end if;
   ledger_rate:=(ledger_fx.body->>'rate')::numeric;
 end if;
 for line in select value from jsonb_array_elements(s->'lines') loop
   perform taxon.check(jsonb_typeof(line)='object' and not exists(select from jsonb_each(line) a(field,val) where jsonb_typeof(val) in ('array','object')),
     'Invalid line details');
   qty:=books.amount(line->>'qty',4);price:=books.amount(line->>'price');
   part:=round(qty*price,2)-books.amount(coalesce(line->>'discount','0'));
   perform taxon.check(qty>0 and part>0,'Check quantity, unit price and line discount');
   gross:=gross+part;
 end loop;
 perform taxon.check(cut<gross,'Discount exhausts this transaction');
 for line in select value from jsonb_array_elements(s->'lines') loop
   it:=taxon.live(c,'*','item','*',line->>'sku',d);
   prof:=taxon.live(c,b,'profile',m,line->>'sku',d);
   cls:=taxon.live(c,'*','code',m,(prof.body->>'framework')||'/'||(prof.body->>'code'),d);
   perform taxon.check(it.id is not null and prof.id is not null and cls.id is not null
     and prof.body->>'codeId'=cls.id::text and prof.body->>'itemId'=it.id::text,'No current verified classification for '||coalesce(line->>'sku','item'));
   if kind='Purchase' and nullif(trim(line->>'supplierCode'),'') is not null and upper(trim(line->>'supplierCode'))<>cls.body->>'code' then
     perform taxon.check(exists(select 1 from taxon.issue where company=c and branch=b and
       ref=concat_ws('/',s->>'party',prof.id,line->>'supplierCode') and resolution is not null),'Supplier classification conflict. Request a review before receiving.');
   end if;
   count_rules:=0;
   for rule in select * from taxon.entry r where r.company=c and r.branch=b and r.market=m and r.kind='rule'
    and r.state='Approved' and r.starts<=d and (r.ends is null or r.ends>=d)
    and r.body->>'treatment'=prof.body->>'treatment' and r.body->>'regime'=settings->>'regime'
    and r.body->>'side'=s->>'side' and r.body->>'flow'=s->>'flow'
    and r.body->>'buyer'=local_buyer and r.body->>'seller'=local_seller and r.body->>'jurisdiction'=j
    and r.body->>'sourcing'=s->>'sourcing'
    and coalesce(r.body->>'special','')=coalesce(s->>'special','')
    and (nullif(r.body->>'place','') is null or r.body->>'place'=place)
    and (nullif(r.body->>'location','') is null or r.body->>'location'=s->>'location')
    and (nullif(r.body->>'framework','') is null or r.body->>'framework'=cls.body->>'framework')
    limit 2 loop
     count_rules:=count_rules+1;
   end loop;
   perform taxon.check(count_rules=1,case when count_rules>1 then 'Conflicting rules. Request review.' else 'No verified rule matches these circumstances.' end);
   perform taxon.check(j=case rule.body->>'sourcing' when 'Origin' then case when kind='Sale' then settings->>'jurisdiction' else s->>'location' end
     when 'Destination' then case when kind='Purchase' then settings->>'jurisdiction' else s->>'location' end else place end,
     'Tax jurisdiction conflicts with the sourcing method');
   if m='IN' and s->>'flow'='Domestic' and rule.body->>'mode' in ('Taxable','Reduced','Reverse charge') then
     region:=case when kind='Sale' then settings->>'jurisdiction' else s->>'location' end;
     perform taxon.check((region<>place)=((rule.body->'components') @> '[{"name":"IGST"}]'),'Check GST components against supplier state and place of supply');
   end if;
   qty:=(line->>'qty')::numeric;price:=(line->>'price')::numeric;
   part:=round(qty*price,2)-coalesce((line->>'discount')::numeric,0);
   reduction:=round((subtotal+part)*cut/gross,2)-round(subtotal*cut/gross,2);
   subtotal:=subtotal+part;part:=part-reduction;
   perform taxon.check(part>0,'Discount exhausts a line');
   factor:=1;
   for component in select value from jsonb_array_elements(rule.body->'components') loop
     factor:=factor+(component->>'rate')::numeric/100*case when component->>'basis'='Compound' then factor else 1 end;
   end loop;
   base:=case when s->>'pricing'='Inclusive' and rule.body->>'mode'<>'Reverse charge'
      then taxon.rounding(part/factor,precision_n,policy) else part end;
   components:='[]';vat:=0;
   for component in select value from jsonb_array_elements(rule.body->'components') loop
     amount:=taxon.rounding((base+case when component->>'basis'='Compound' then vat else 0 end)*(component->>'rate')::numeric/100,precision_n,policy);
     vat:=vat+amount;
     components:=components||jsonb_build_object('name',component->>'name','rate',component->>'rate','basis',component->>'basis','amount',amount);
   end loop;
   fee:=0;
   if rule.body->>'mode'='Reverse charge' then fee:=vat;reverse_due:=reverse_due+vat;vat:=0;end if;
   adjustment:=case when s->>'pricing'='Inclusive' then part-base-vat else 0 end;
   base:=base+adjustment;
   perform taxon.check(base>0,'Rounding exhausts a line');
   net:=net+base; tax:=tax+vat;total:=net+tax;
   base_total:=base_total+round(base*multiplier,2);base_tax:=base_tax+round(vat*multiplier,2);
   ledger_total:=ledger_total+round(base*ledger_rate,2)+round(vat*ledger_rate,2);
   output:=output||jsonb_build_object('sku',it.ref,'description',it.body->>'description','type',it.body->>'type','profile',prof.id,
    'brand',it.body->>'brand','model',it.body->>'model','category',it.body->>'category',
    'codeId',cls.id,'code',cls.body->>'code','framework',cls.body->>'framework','official',cls.body->>'description',
    'verified',cls.verified_on,'codeVersion',cls.version,'source',cls.body->>'source','supplierCode',line->>'supplierCode',
    'rule',rule.id,'ruleSource',rule.body->>'source','version',rule.version,'mode',rule.body->>'mode','treatment',prof.body->>'treatment',
    'qty',qty,'price',price,'discount',coalesce((line->>'discount')::numeric,0)+reduction,'components',components,
    'rounding',adjustment,'net',base,'tax',vat,'reverse',fee,'total',base+vat,'baseNet',round(base*multiplier,2),'baseTax',round(vat*multiplier,2),
    'ledgerNet',round(base*ledger_rate,2),'ledgerTax',round(vat*ledger_rate,2));
 end loop;
 if settings->>'display'=currency then display_total:=total;
 elsif settings->>'display'=settings->>'base' then display_total:=base_total+base_tax;
 else
   display_rate:=taxon.live(c,b,'fx',m,(settings->>'display')||'/'||(settings->>'base'),d);
   display_total:=round((base_total+base_tax)/(display_rate.body->>'rate')::numeric,2);
 end if;
 result:=jsonb_build_object('context',s,'market',m,'branch',b,'partyName',identity_key,'settingsId',cfg.id,'regime',settings->>'regime',
   'displayTotal',display_total,'displayRateId',display_rate.id,'displayRate',display_rate.body->>'rate',
   'numberFormat',settings->>'numberFormat','dateFormat',settings->>'dateFormat',
   'registration',settings->>'registration','currency',currency,'base',settings->>'base','display',settings->>'display',
   'invoiceNote',settings->>'invoiceNote','sellerStatus',local_seller,'buyerStatus',local_buyer,
   'rate',multiplier,'rateDate',fx.starts,'rateSource',fx.body->>'source','net',net,'tax',tax,'total',total,'reverse',reverse_due,
    'rateId',fx.id,'ledgerRate',ledger_rate,'ledgerRateId',ledger_fx.id,'ledgerDate',ledger_fx.starts,'ledgerSource',ledger_fx.body->>'source',
    'ledgerTotal',ledger_total,'ledgerRounding',ledger_total-round(total*ledger_rate,2),
   'baseTotal',base_total+base_tax,'fxRounding',base_total+base_tax-round(total*multiplier,2),'lines',output);
 return result;
end $$;

create function taxon.run(c uuid,q jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 b text:=coalesce(q->>'branch','MAIN'); role_name text; op text:=q->>'op'; k text:=q->>'kind'; m text:=q->>'market';
 query text:=upper(trim(left(q->>'query',100))); rows_out jsonb:='[]'; x jsonb; result jsonb; r taxon.entry; v taxon.document;
 mutation jsonb; n int:=0; errors int:=0; key text; message text; admin boolean;
begin
 perform taxon.check(b ~ '^[A-Z0-9_-]{1,20}$' and length(q::text)<2000000,'Invalid branch or request size');
 role_name:=taxon.actor(c,b,'view');admin:=role_name in ('CEO','Company Manager');
 if op='context' then
   r:=taxon.config(c,b,(q->>'date')::date);
   if r.id is null then return null;end if;
   return r.body-'registration';
 elsif op='impact' then
   perform taxon.actor(c,b,'config');
   select * into r from taxon.entry where company=c and branch=b and market=m and kind='config' and state='Verified' and id=(q->>'id')::uuid;
   perform taxon.check(r.id is not null,'Select a verified regional proposal');
   return taxon.impact(c,b,m,'',greatest(r.starts,current_date),r.body->>'regime');
 elsif op='dashboard' then
   return taxon.impact(c,b,m,coalesce(q->>'category',''))||jsonb_build_object('role',role_name,'branch',b,'branches',
     (select jsonb_agg(distinct branch) from taxon.entry where company=c and kind='config' and (admin or branch=b)),
     'settings',(taxon.config(c,b,current_date)).body-'registration','recent',
     (select coalesce(jsonb_agg(t),'[]') from (select ref,changed,market,state,version from taxon.entry where company=c and kind='code' and market=m order by changed desc limit 5)t));
 elsif op='list' then
   select coalesce(jsonb_agg(t),'[]') into result from (
     select id,branch,kind,market,ref,version,starts,ends,state,verified_on,changed,
       case when kind='config' and not admin then body-'registration' else body end as body
     from taxon.entry e where company=c and kind=k and branch in (b,'*')
      and (m is null or m='' or market=m or (kind='item' and body->'markets' ? m))
      and (nullif(q->>'state','') is null or state=q->>'state')
      and (nullif(q->>'date','') is null or starts<=(q->>'date')::date and (ends is null or ends>=(q->>'date')::date))
      and (nullif(q->>'type','') is null or body->>'type'=q->>'type')
      and (nullif(q->>'category','') is null or body->>'category'=q->>'category')
      and (nullif(q->>'framework','') is null or body->>'framework'=q->>'framework')
      and (not q ? 'parent' or coalesce(body->>'parent','')=q->>'parent')
      and (nullif(query,'') is null or ref=query or body->>'code'=query or
        (not coalesce((q->>'exact')::boolean,false) and
         (ref like query||'%' or body->>'code' like query||'%' or body->>'treatment' ilike query||'%' or
          k in ('item','code') and to_tsvector('simple',body) @@ plainto_tsquery('simple',query))))
      order by changed desc,id limit 51 offset greatest(0,coalesce((q->>'offset')::int,0))
    ) t;
   return result;
 elsif op='history' then
   return (select coalesce(jsonb_agg(t),'[]') from (select * from taxon.event where company=c and branch in (b,'*')
    and (nullif(query,'') is null or upper(target)=query or upper(detail->>'ref')=query)
    order by id desc limit 51 offset greatest(0,coalesce((q->>'offset')::int,0)))t);
 elsif op='exceptions' then
   return jsonb_build_object('products',(select coalesce(jsonb_agg(t),'[]') from (select * from taxon.coverage(c,b,m,current_date,coalesce(q->>'category',''),
       (select body->>'regime' from taxon.config(c,b,current_date) where market=m))
       where problem is not null order by sku limit 51 offset greatest(0,coalesce((q->>'offset')::int,0)))t),
    'issues',(select coalesce(jsonb_agg(t),'[]') from (select * from taxon.issue where company=c and branch=b and resolution is null order by opened desc limit 50)t),
    'expiring',(select coalesce(jsonb_agg(t),'[]') from (select kind,ref,ends,state from taxon.entry where company=c and branch in (b,'*') and market=m
       and (state in ('Pending','Verified') or state='Approved' and ends<=current_date+30) order by changed desc limit 50)t));
 elsif op='suggest' then
   return (with terms as (select distinct lower(w) w from regexp_split_to_table(left(q->>'description',500),'[^[:alnum:]]+') w where length(w)>1 limit 18),
    hits as (select e.id,e.ref,e.body,e.state,e.verified_on, array_agg(terms.w order by terms.w) as matches
      from terms join taxon.entry e on to_tsvector('simple',e.body) @@ plainto_tsquery('simple',terms.w)
      where company=c and market=m and kind='code' and state<>'Rejected' and body->>'type'=q->>'type'
       and starts<=current_date and (ends is null or ends>=current_date) group by e.id
       order by (e.state='Approved') desc,count(*) desc,e.ref limit 8)
    select coalesce(jsonb_agg(to_jsonb(hits)||jsonb_build_object('confidence',round(100.0*cardinality(matches)/(select count(*) from terms)))),'[]') from hits);
 elsif op='profile' then
   r:=taxon.live(c,b,'profile',m,q->>'sku',coalesce((q->>'date')::date,current_date));
   if r.id is null or (taxon.live(c,'*','code',m,(r.body->>'framework')||'/'||(r.body->>'code'),coalesce((q->>'date')::date,current_date))).id::text is distinct from r.body->>'codeId'
      or (taxon.live(c,'*','item','*',r.ref,coalesce((q->>'date')::date,current_date))).id::text is distinct from r.body->>'itemId' then return null;end if;
   return to_jsonb(r);
 elsif op='document' then
   select * into v from taxon.document where company=c and branch=b and id=(q->>'id')::uuid;
   perform taxon.check(v.id is not null,'Document unavailable');
   perform taxon.check(role_name in ('CEO','Company Manager','Finance Manager') or v.kind='Purchase' and role_name='Inventory Manager'
     or v.kind='Sale' and role_name='Sales Executive','Document access denied');
   if role_name in ('Inventory Manager','Sales Executive') then
     return (v.snapshot-'registration') #- '{context,evidence}';
   end if;
   return v.snapshot;
 elsif op='preview' then
   perform taxon.check(q#>>'{spec,side}' in ('Sale','Purchase'),'Choose a sale or purchase');
   perform taxon.actor(c,b,case when role_name='Finance Manager' then 'view' else q#>>'{spec,side}' end);
   result:=taxon.determine(c,b,q->'spec');
   return (case when role_name in ('Inventory Manager','Sales Executive') then result-'registration' else result end)||jsonb_build_object('review',md5(result::text));
 end if;
 perform pg_advisory_xact_lock(hashtextextended('taxon.'||c::text,0));
 if op='issue' then
   key:=trim(q->>'ref');message:=trim(q->>'reason');
   perform taxon.check(length(key) between 1 and 240 and length(message) between 1 and 500,'Explain the correction request');
   insert into taxon.issue(company,branch,ref,reason,actor) values(c,b,key,message,auth.uid())
    on conflict(company,branch,ref) do update set reason=excluded.reason,actor=auth.uid(),resolution=null,opened=now();
   perform taxon.record(c,b,op,key,jsonb_build_object('reason',message));
   return jsonb_build_object('ref',key);
 elsif op='resolve' then
   perform taxon.actor(c,b,'review');
   perform taxon.check(length(trim(q->>'reason')) between 1 and 500,'A review decision is required');
   update taxon.issue set resolution=q->>'reason' where company=c and branch=b and id=(q->>'id')::uuid and resolution is null returning ref into key;
   perform taxon.check(found,'Issue is already resolved or unavailable');
   perform taxon.record(c,b,op,key,jsonb_build_object('reason',q->>'reason'));
   return jsonb_build_object('ref',key);
 elsif op='batch' then
   perform taxon.actor(c,b,'import');
   perform taxon.check(jsonb_array_length(q->'rows') between 1 and 250 and q->>'action' in ('submit','verify','approve'),'Use 1 to 250 changes');
   key:=encode(sha256(convert_to((q->>'action')||(q->'rows')::text,'UTF8')),'hex');
   if q->>'commit'='yes' then
     perform taxon.check(exists(select from taxon.event where company=c and branch=b and actor=auth.uid() and action='preview batch'
       and target=key and id=(q->>'preview')::bigint and at>now()-interval '30 minutes'),'Validate the current batch before confirming');
   end if;
   begin
     for x in select value from jsonb_array_elements(q->'rows') loop
       n:=n+1;
       begin
         perform taxon.check(coalesce(x->>'kind','')<>'config','Review regional changes one at a time');
         mutation:=taxon.change(c,b,q->>'action',x);
         rows_out:=rows_out||mutation;
       exception when others then
         errors:=errors+1;
         rows_out:=rows_out||jsonb_build_object('row',n,'error',sqlerrm);
       end;
     end loop;
     if errors>0 or q->>'commit' is distinct from 'yes' then raise sqlstate 'TX001';end if;
   exception when sqlstate 'TX001' then null;
   end;
   if errors=0 and q->>'commit' is distinct from 'yes' then
     insert into taxon.event(company,branch,actor,action,target,detail) values(c,b,auth.uid(),'preview batch',key,
       jsonb_build_object('action',q->>'action','count',n)) returning id::text into message;
   end if;
   return jsonb_build_object('rows',rows_out,'preview',message,'errors',errors,'applied',errors=0 and coalesce(q->>'commit'='yes',false));
 end if;
 return taxon.change(c,b,op,q->'record');
end $$;

create function public.taxonomy(company uuid,command jsonb) returns jsonb language sql security invoker set search_path='' as $$
 select taxon.run(company,command)
$$;
revoke all on function public.taxonomy(uuid,jsonb) from public,anon;
grant execute on function public.taxonomy(uuid,jsonb) to authenticated;

-- Store a small link in the operational row. Never broadcast registrations with whole register reads.
alter table public.orders add column tax_data jsonb;
alter table public.procurement_requests add column tax_data jsonb;
alter table public.procurement_orders add column tax_data jsonb;
alter table public.vehicles add column tax_receipt jsonb;

create function taxon.attach() returns trigger language plpgsql security definer set search_path='' as $$
declare
 c uuid:=new.company_id; side text:=case tg_table_name when 'orders' then 'Sale' else 'Purchase' end;
 src text; v taxon.document; x jsonb:=new.tax_data; b text:=x->>'branch'; s jsonb:=x->'spec'; doc jsonb;
 qty numeric; r jsonb:=to_jsonb(new); prior jsonb:=to_jsonb(old); summary text;
 req public.procurement_requests;
begin
 src:=case tg_table_name when 'orders' then r->>'id' when 'procurement_requests' then r->>'procurement_id' else 'PO/'||(r->>'id') end;
 if tg_op='UPDATE' and old.tax_data is not null then
   perform taxon.check(r->'request_id' is not distinct from prior->'request_id','Classified purchase request link is locked');
   perform taxon.check(x=old.tax_data and c=old.company_id and (r->'id',r->'procurement_id',r->'customer_name',r->'quantity',r->'order_date',r->'selling_price',
     r->'supplier_id',r->'unit_buy_price',r->'currency',r->'vehicle',r->'vehicle_brand',r->'vehicle_model',r->'item_type')
    is not distinct from (prior->'id',prior->'procurement_id',prior->'customer_name',prior->'quantity',prior->'order_date',prior->'selling_price',
     prior->'supplier_id',prior->'unit_buy_price',prior->'currency',prior->'vehicle',prior->'vehicle_brand',prior->'vehicle_model',prior->'item_type'),
     'Classified source is locked. Use a reviewed correction or reversal.');
   return new;
 end if;
 if tg_table_name='procurement_orders' and (r->>'request_id' is not null or r->>'procurement_id' is not null) then
   select * into req from public.procurement_requests where company_id=c
    and (id::text=r->>'request_id' or procurement_id=r->>'procurement_id')
    order by (id::text=r->>'request_id') desc nulls last limit 1;
   if req.tax_data is not null then
     perform taxon.actor(c,req.tax_data->>'branch','Purchase');
     perform taxon.check((x is null or x=req.tax_data)
       and (r->>'request_id' is null or req.id::text=r->>'request_id')
       and (r->>'procurement_id' is null or req.procurement_id=r->>'procurement_id')
       and req.supplier_id::text=r->>'supplier_id' and req.quantity=(r->>'quantity')::numeric
       and req.currency=r->>'currency' and req.unit_buy_price=coalesce(r->>'unit_buy_price',r->>'unit_purchase_cost')::numeric,
       'Purchase order differs from its classified request. Review the source.');
     new.tax_data:=req.tax_data;
     perform taxon.record(c,req.tax_data->>'branch','purchase order',req.tax_data->>'id',jsonb_build_object('ref',src));
     return new;
   end if;
 end if;
 if x is null then
   if tg_op='INSERT' and (taxon.config(c,'MAIN',current_date)).body->>'policy'='Required' then
     raise exception 'This company requires classified lines. Review the tax calculation before saving.';
   end if;
   return new;
 end if;
 perform taxon.check(b ~ '^[A-Z0-9_-]{1,20}$' and s->>'side'=side and r->>'order_date'=s->>'date','Check tax date, branch and transaction type');
 perform taxon.actor(c,b,side);
 perform taxon.check(not exists(select 1 from books.voucher where company=c and kind=(s->>'side') and form->>'source'=src and state<>'Cancelled'),
   'An invoice already references this source');
 doc:=taxon.determine(c,b,s);
 perform taxon.check(x->>'review'=md5(doc::text),'Tax context changed. Review again.');
 select sum((l->>'qty')::numeric),string_agg(l->>'description',', ' order by n) into qty,summary from jsonb_array_elements(doc->'lines') with ordinality a(l,n);
 perform taxon.check(qty=trunc(qty) and qty between 1 and 1000000,'Operational quantities must total whole units');
 if side='Sale' then
   perform taxon.check((doc->>'ledgerTotal')::numeric>0 and r->>'customer_name'=doc->>'partyName','Orders require a direct INR reporting rate and matching customer');
   new.quantity:=qty; new.vehicle:=left(summary,220); new.selling_price:=(doc->>'ledgerTotal')::numeric;
 else
   perform taxon.check(r->>'supplier_id'=s->>'party' and jsonb_array_length(doc->'lines')=1 and (r->>'quantity')::numeric=qty
     and (r->>'unit_buy_price')::numeric=(doc#>>'{lines,0,price}')::numeric and r->>'currency'=doc->>'currency'
     and (case lower(r->>'item_type') when 'service' then 'Service' else 'Goods' end)=doc#>>'{lines,0,type}',
     'Check purchase item, quantity, currency, price and supplier');
   if lower(r->>'item_type')='vehicle' then
     perform taxon.check(doc->>'currency'='INR','Convert vehicle receipt costs through the INR stock workflow first');
   end if;
 end if;
 insert into taxon.document(company,branch,kind,source,snapshot,actor)
 values(c,b,side,src,doc||jsonb_build_object('calculatedAt',clock_timestamp()),auth.uid()) returning * into v;
 new.tax_data:=jsonb_build_object('id',v.id,'branch',b,'market',doc->>'market','party',s->>'party');
 perform taxon.record(c,b,'snapshot',v.id::text,jsonb_build_object('ref',src,'side',side));
 return new;
end $$;
create trigger taxonomy_order before insert or update on public.orders for each row execute function taxon.attach();
create trigger taxonomy_request before insert or update on public.procurement_requests for each row execute function taxon.attach();
create trigger taxonomy_purchase before insert or update on public.procurement_orders for each row execute function taxon.attach();

create function taxon.stock() returns trigger language plpgsql security definer set search_path='' as $$
begin
 new.tax_receipt:=null;
 if new.linked_procurement_id is not null then
   select tax_data into new.tax_receipt from public.procurement_requests where company_id=new.company_id and procurement_id=new.linked_procurement_id;
 end if;
 return new;
end $$;
create trigger taxonomy_stock before insert or update of linked_procurement_id,company_id,tax_receipt on public.vehicles for each row execute function taxon.stock();

-- Keep receipt status, immutable tax context and VIN creation in the same transaction.
do $$
declare src text:=pg_get_functiondef('public.receive_procurement(uuid,jsonb,text)'::regprocedure);
begin
 perform taxon.check(position('engine_number,additional_units,order_date' in src)>0 and
   position('req.additional_units,req.order_date' in src)>0 and position('order_date=req.order_date' in src)>0,'Review the receipt RPC before upgrading');
 src:=replace(src,'engine_number,additional_units,order_date','engine_number,additional_units,order_date,tax_data');
 src:=replace(src,'req.additional_units,req.order_date','req.additional_units,req.order_date,req.tax_data');
 src:=replace(src,'order_date=req.order_date','order_date=req.order_date,tax_data=req.tax_data');
 execute src;
end $$;

-- The original books calculation still validates the company, party, stock,
-- journal, credit and reversal. Classified source amounts replace manual rates.
create function taxon.invoice(c uuid,f jsonb) returns jsonb language plpgsql set search_path='' as $$
declare
 side text:=f->>'kind'; src text:=f->>'source'; link jsonb; original jsonb; v taxon.document;
begin
 if side not in ('Sale','Purchase') or nullif(src,'') is null then return null;end if;
 if side='Sale' then
   select tax_data into link from public.orders where company_id=c and id=src;
 elsif left(src,3)='PO/' then
   select p.tax_data, r.tax_data into link,original from public.procurement_orders p
    left join public.procurement_requests r on r.company_id=c and (r.id=p.request_id or r.procurement_id=p.procurement_id)
    where p.company_id=c and p.id::text=substr(src,4) order by (r.id=p.request_id) desc nulls last limit 1;
   perform taxon.check(link is null or original is null or link=original,'Conflicting procurement sources. Request review.');
   link:=coalesce(link,original);
 else
   select tax_data into link from public.procurement_requests where company_id=c and procurement_id=src;
 end if;
 if link is null then return null;end if;
 select * into v from taxon.document where company=c and id=(link->>'id')::uuid and kind=side;
 perform taxon.check(v.id is not null and v.branch=coalesce(f->>'branch','MAIN') and v.snapshot#>>'{context,party}'=f->>'party'
  and (v.snapshot->>'ledgerTotal')::numeric>0 and (v.snapshot->>'reverse')::numeric=0,'Check party, branch or ledger support for this treatment');
 perform taxon.actor(c,v.branch,'view');
 perform taxon.check(jsonb_array_length(f->'items')=jsonb_array_length(v.snapshot->'lines')
   and books.amount(coalesce(f->>'discount','0'))=0 and books.amount(coalesce(f->>'charges','0'))=0,
   'Use the confirmed source lines and adjustments');
 return v.snapshot;
end $$;

do $$
declare src text:=pg_get_functiondef('books.calculate(uuid,jsonb)'::regprocedure);
begin
 perform taxon.check(position('vat:=round(base*rate/100,2);' in src)>0 and
  position('items:=items||item;' in src)>0 and position('gross numeric:=0;' in src)>0 and
  position('cut:=books.amount(' in src)>0,'Review installed Finance calculator before upgrading');
  src:=replace(src,'gross numeric:=0;', 'proof jsonb; posting_lines jsonb; locked_line jsonb; units integer; gross numeric:=0;');
 src:=replace(src,'cut:=books.amount(', $patch$proof:=taxon.invoice(c,f);
   if proof is not null then
     posting_lines:=proof->'lines';
     units:=cardinality(pr.inventory_ids);
     if not sale and units>0 then
       locked_line:=posting_lines->0;
       perform taxon.check(units=(locked_line->>'qty')::numeric and units<=40 and array_position(pr.inventory_ids,null) is null,
         'Check receipt quantity. Finance supports up to 40 inventory rows.');
       -- Allocate cumulative cents to each vehicle. Keep the original single
       -- commercial line and component totals unchanged on the invoice.
       select jsonb_agg(jsonb_build_object('stock',u.id,'qty',1,'description',locked_line->>'description',
          'price',locked_line->>'price','type',locked_line->>'type','sku',locked_line->>'sku',
          'code',locked_line->>'code','framework',locked_line->>'framework','sourceLine',1,
          'ledgerNet',round(a.net_amount*u.pos/units,2)-round(a.net_amount*(u.pos-1)/units,2),
          'ledgerTax',round(a.tax_amount*u.pos/units,2)-round(a.tax_amount*(u.pos-1)/units,2)) order by u.pos)
       into posting_lines from unnest(pr.inventory_ids) with ordinality u(id,pos)
       cross join (select (locked_line->>'ledgerNet')::numeric net_amount,(locked_line->>'ledgerTax')::numeric tax_amount) a;
     end if;
     f:=jsonb_set(f,'{items}',(select jsonb_agg(jsonb_build_object('name',l->>'description','unit','Unit',
      'qty',l->>'qty','price',l->>'price','rate','0','discount','0','stock',coalesce(l->>'stock',f->'items'->(n::int-1)->>'stock')) order by n)
      from jsonb_array_elements(posting_lines) with ordinality a(l,n)));
   end if;
   cut:=books.amount($patch$);
 src:=replace(src,'vat:=round(base*rate/100,2);',$patch$
   if proof is null then vat:=round(base*rate/100,2);
   else
     locked_line:=posting_lines->jsonb_array_length(items);
     base:=(locked_line->>'ledgerNet')::numeric;vat:=(locked_line->>'ledgerTax')::numeric;
     perform taxon.check(base>0 and not (locked_line->>'type'='Service' and nullif(x->>'stock','') is not null),'Invalid rounded base or service stock');
     price:=round(base/qty,2);
   end if;
   $patch$);
 src:=replace(src,'items:=items||item;', $patch$if proof is not null then
    item:=item||jsonb_build_object('discount','0','rate',null,'classification',locked_line);
   end if;
   items:=items||item;$patch$);
 src:=replace(src,'if src is not null and tax>0 then','if proof is null and src is not null and tax>0 then');
 src:=replace(src,'pr.status in (''Received'',''Added To Inventory'')','pr.status in (''Received'',''Arrived'',''Added To Inventory'')');
 src:=replace(src,'pr.status not in (''Received'',''Added To Inventory'')','pr.status not in (''Received'',''Arrived'',''Added To Inventory'')');
 src:=replace(src,'return jsonb_build_object(''total'',total::numeric(20,2)::text',
  'return (case when proof is null then ''{}''::jsonb else jsonb_build_object(''taxonomy'',proof) end)||jsonb_build_object(''total'',total::numeric(20,2)::text');
 perform taxon.check(position('''taxonomy'',proof' in src)>0,'Invoice snapshot hook missing');
 execute src;
end $$;

-- Finance can retrieve the same compact pointers through its existing PO picker.
do $$
declare src text:=pg_get_functiondef('books.transactions(uuid,jsonb)'::regprocedure);
begin
 perform taxon.check(position('select id,procurement_number,supplier_id,item_name,quantity,status,' in src)>0,
    'Review purchase order selector before upgrading');
 execute replace(src,'select id,procurement_number,supplier_id,item_name,quantity,status,',
    'select id,procurement_number,supplier_id,item_name,quantity,status,procurement_id,request_id,tax_data,');
end $$;

create function taxon.remind(c uuid,u uuid,r text) returns void language plpgsql set search_path='' as $$
begin
 if r not in ('CEO','Company Manager','Finance Manager','Inventory Manager') then return;end if;
 with tasks as (
  select id::text ident,branch,market,kind,ref,
   case when state='Pending' then 'Verify '||kind when state='Verified' then 'Approve '||kind
    when kind='item' then 'Missing regional profile'
    when starts>current_date then 'Upcoming tax change' else 'Review affected classifications' end title
  from taxon.entry t where company=c and (branch in ('MAIN','*') or r in ('CEO','Company Manager'))
    and (state in ('Pending','Verified') or state='Approved' and (
     kind='rule' and starts between current_date+1 and current_date+30
     or kind in ('code','rule') and ends between current_date and current_date+14
     or kind='item' and starts<=current_date and (ends is null or ends>=current_date)
       and exists(select from jsonb_array_elements_text(body->'markets') a(m) where (taxon.live(c,'MAIN','profile',m,t.ref,current_date)).id is null)))
    and (r in ('CEO','Company Manager') or r='Finance Manager' and kind<>'config' and state<>'Verified' or r='Inventory Manager' and kind='item' and state='Approved')
  union all
  select 'config-'||branches.branch,branches.branch,branches.market,'config','REGION','Missing regional configuration'
   from (select distinct on (branch) branch,market from taxon.entry
    where company=c and branch<>'*' and state='Approved' and kind in ('profile','rule','config')
    and r in ('CEO','Company Manager') order by branch,changed desc) branches
   where (taxon.config(c,branches.branch,current_date)).id is null
  union all
  select id::text,branch,'','issue',ref,'Review classification conflict' from taxon.issue where company=c and resolution is null
   and (r in ('CEO','Company Manager') or r='Finance Manager' and branch='MAIN')
 ), queue as (select * from tasks order by ident limit 80),
 inserted as (
  insert into public.system_notifications as dest(company_id,recipient_id,notification_type,severity,title,message,linked_module,linked_record_id,action_key,action_info)
  select c,u,'Finance','Medium',title,ref,'Taxonomy',ref,'taxon/'||ident,
   jsonb_build_object('role',r,'strength','Required','department',case when kind='item' then 'Inventory' else 'Finance' end,
    'taxonomy',kind,'market',market,'branch',branch,'target',ident) from queue
  on conflict(company_id,recipient_id,action_key) where action_key is not null do update set
   title=excluded.title,action_info=excluded.action_info,changed_at=now(),edition=gen_random_uuid(),resolved_at=null,read_at=null
   where dest.resolved_at is not null or dest.title<>excluded.title or dest.action_info<>excluded.action_info
 )
 update public.system_notifications n set resolved_at=now(),changed_at=now(),edition=gen_random_uuid()
 where company_id=c and recipient_id=u and action_key like 'taxon/%' and resolved_at is null
   and not exists(select 1 from queue where 'taxon/'||ident=n.action_key);
end $$;
do $$
declare src text:=pg_get_functiondef('synchrony.inbox(uuid,jsonb)'::regprocedure);
begin
 perform taxon.check(position('perform books.remind(c,u,r);' in src)>0,'Synchrony reminder hook missing');
 execute replace(src,'perform books.remind(c,u,r);','perform books.remind(c,u,r); perform taxon.remind(c,u,r);');
end $$;

revoke all on all functions in schema taxon from public,anon,authenticated;
grant execute on function taxon.run(uuid,jsonb) to authenticated;
