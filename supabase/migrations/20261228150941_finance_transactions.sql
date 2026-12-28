-- Finance 2. Operational proposals feed the existing locked books journal.
alter table books.config add column tolerance numeric(5,2) not null default 0 check(tolerance between 0 and 100),
 add column credit_policy text not null default 'Warn' check(credit_policy in ('Warn','Approve','Block')),
 add column modes text not null default 'Cash,Bank transfer,UPI,Cheque,Card,Other';
create table books.series(
 company uuid references books.config, branch text check(branch ~ '^[A-Z0-9_-]{1,12}$'),
 kind text, prefix text not null check(prefix ~ '^[A-Z0-9_-]{1,12}$'),
 primary key(company,branch,kind)
);
create table books.counter(
 company uuid, branch text, kind text, fy date, number bigint not null,
 primary key(company,branch,kind,fy), foreign key(company,fy) references books.period,
 foreign key(company,branch,kind) references books.series
);
create table books.voucher(
 company uuid, id uuid default gen_random_uuid(), kind text not null, branch text not null, fy date not null,
 number text not null, dated date not null, reference text not null check(length(trim(reference)) between 1 and 100),
 side text, party text, name text, due date, total numeric(20,2) not null check(total>0),
 state text not null check(state in ('Draft','Pending Approval','Approved','Posted','Reversed','Cancelled')),
 maker uuid not null, modified_by uuid not null, approved_by uuid, required boolean not null,
 form jsonb not null, calc jsonb not null, journal uuid, original uuid, undo boolean not null default false,
 version int not null default 1, changed timestamptz not null default clock_timestamp(),
 primary key(company,id), unique(company,number), unique(company,journal),
 foreign key(company,fy) references books.period, foreign key(company,journal) references books.journal,
 foreign key(company,original) references books.voucher,
 check((state in ('Posted','Reversed'))=(journal is not null)),
 check(approved_by is null or (approved_by<>maker))
);
create unique index unique_document on books.voucher(company,fy,kind,coalesce(party,''),lower(reference)) where state<>'Cancelled' and not undo;
create unique index single_undo on books.voucher(company,original) where undo and state<>'Cancelled';
create unique index billed_source on books.voucher(company,kind,(form->>'source')) where not undo and state not in ('Cancelled','Reversed') and kind in ('Sale','Purchase') and nullif(form->>'source','') is not null;
create index party_vouchers on books.voucher(company,side,party,dated);
create index voucher_work on books.voucher(company,state,due);
create index voucher_dates on books.voucher(company,dated desc,id);
create index voucher_original on books.voucher(company,original);
create table books.allocation(
 company uuid, payment uuid, invoice uuid, amount numeric(20,2) not null check(amount>0),
 primary key(company,payment,invoice), foreign key(company,payment) references books.voucher,
 foreign key(company,invoice) references books.voucher
);
create index allocation_bill on books.allocation(company,invoice);
create table books.terms(
 company uuid references books.config, supplier uuid, days int not null check(days between 0 and 365),
 ceiling numeric(20,2) check(ceiling>=0),primary key(company,supplier)
);
do $$
declare t text;
begin
 foreach t in array array['series','counter','voucher','allocation','terms'] loop
   execute format('alter table books.%I enable row level security',t);
   execute format('revoke all on books.%I from public,anon,authenticated',t);
 end loop;
end $$;

-- Fixed control accounts with configurable cash and bank leaves.
create function books.controls(c uuid) returns void language plpgsql set search_path='' as $$
begin
 insert into books.account(company,code,name,class,parent,grouping) values
 (c,'AR','Customer receivables','Asset','1130',false),
 (c,'AP','Supplier payables','Liability','2110',false),
 (c,'INPUT','Eligible input tax','Asset','1150',false),
 (c,'OUTPUT','Output tax','Liability','2120',false),
 (c,'PREPAY','Supplier advances','Asset','1100',false),
 (c,'DEPOSIT','Customer advances','Liability','2100',false),
 (c,'PURCHASE','Purchases and charges','Direct expense','5000',false),
 (c,'VAR','Purchase price variance','Direct expense','5000',false)
 on conflict(company,code) do nothing;
 if exists(select from books.account a join (values ('AR','1130'),('AP','2110'),('INPUT','1150'),('OUTPUT','2120'),
     ('PREPAY','1100'),('DEPOSIT','2100'),('PURCHASE','5000'),('VAR','5000')) x(k,p) on a.code=x.k
     where company=c and (a.grouping or a.parent is distinct from x.p)) then raise exception 'Control account conflict'; end if;
end $$;
create function books.install_controls() returns trigger language plpgsql set search_path='' as $$
begin perform books.controls(new.company); return new; end $$;
create trigger transaction_accounts after insert on books.period for each row execute function books.install_controls();
select books.controls(company) from books.config;

create function books.voucher_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_table_name='period' then
   if new.locked and not old.locked and exists(select from books.voucher where company=new.company and fy=new.starts and state in ('Draft','Pending Approval','Approved'))
     then raise exception 'Post or cancel open vouchers first'; end if;
 elsif tg_table_name='journal' then
   if new.original is not null and exists(select from books.voucher where company=new.company and journal=new.original)
     then raise exception 'Reverse this transaction from its voucher'; end if;
 else
   if tg_op='DELETE' or old.state in ('Cancelled','Reversed') or
      (old.state='Posted' and (new.state<>'Reversed' or (to_jsonb(old)-array['state','changed','modified_by','version']) is distinct from
      (to_jsonb(new)-array['state','changed','modified_by','version']))) then raise exception 'Voucher is immutable'; end if;
 end if;
 return new;
end $$;
create trigger voucher_period before update of locked on books.period for each row execute function books.voucher_guard();
create trigger voucher_journal before insert on books.journal for each row execute function books.voucher_guard();
create trigger immutable_voucher before update or delete on books.voucher for each row execute function books.voucher_guard();

create function books.amount(t text,places int default 2) returns numeric language plpgsql immutable set search_path='' as $$
begin
 if coalesce(t,'') !~ '^[0-9]{1,15}([.][0-9]{1,4})?$' or scale(t::numeric)>places then raise exception 'Invalid amount, rate or quantity'; end if;
 return t::numeric;
end $$;
create function books.leg(acct text,n numeric) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('code',acct,'n',n)
$$;
create function books.cash(c uuid,k text) returns boolean language sql stable set search_path='' as $$
 with recursive tree as (
   select code,parent from books.account where company=c and code=k and not grouping
   union all select a.code,a.parent from books.account a join tree t on t.parent=a.code where a.company=c
 ) select exists(select from tree where code in ('1110','1120'))
$$;
create function books.admin(c uuid,u uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.company_memberships m join public.profiles p on p.id=m.user_id where
   m.company_id=c and m.user_id=u and m.status='Active' and m.membership_role in ('Owner','Admin','Manager') and p.role in ('CEO','Company Manager'))
$$;
create function books.allowed(c uuid,u uuid) returns boolean language sql stable set search_path='' as $$
 select books.admin(c,u) or exists(select from books.operator a join public.company_memberships m on m.company_id=a.company and m.user_id=a.person
  join public.profiles p on p.id=a.person where a.company=c and a.person=u and m.status='Active' and p.role in ('CEO','Company Manager','Finance Manager'))
$$;

-- Remaining amount for a bill or an advance. A reversal inactivates its original exactly once.
create function books.remaining(c uuid,v uuid) returns numeric language sql stable set search_path='' as $$
 select case when b.kind in ('Sale','Purchase') and b.form->>'basis'='Cash' then 0.00 else b.total
 -coalesce((select sum(a.amount) from books.allocation a join books.voucher p on p.company=c and p.id=a.payment
      where a.company=c and a.invoice=b.id and p.state='Posted' and not p.undo),0)
 -coalesce((select sum(r.total) from books.voucher r where r.company=c and r.original=b.id and r.state='Posted' and not r.undo),0)
 -case when b.kind in ('Receipt','Payment') then coalesce((select sum(amount) from books.allocation where company=c and payment=b.id),0)
        else 0 end end
 from books.voucher b where b.company=c and b.id=v and b.kind in ('Sale','Purchase','Receipt','Payment') and not b.undo and b.state='Posted'
$$;

-- Canonical INR calculations. Never consume a client-supplied journal or computed total.
create function books.calculate(c uuid,f jsonb) returns jsonb language plpgsql set search_path='' as $$
declare
 k text:=f->>'kind'; d date:=(f->>'dated')::date; party_id text:=nullif(f->>'party',''); src text:=nullif(f->>'source','');
 sale boolean:=k in ('Sale','Sales return','Credit note','Receipt'); adj boolean:=k in ('Sales return','Purchase return','Credit note','Debit note');
 s int:=case when sale then 1 else -1 end; who text; person text; term_days int; ceiling numeric;
 bank text:=f->>'cash'; ctrl text:=case when sale then 'AR' else 'AP' end;
 adv text:=case when sale then 'DEPOSIT' else 'PREPAY' end; cash boolean:=coalesce(f->>'basis'='Cash',false);
 cfg books.config; v books.voucher; prior books.voucher; stock public.vehicles; po public.procurement_orders; pr public.procurement_requests; ord public.orders;
 x jsonb; item jsonb; orig jsonb; legs jsonb:='[]'; items jsonb:='[]'; warning text:=''; must boolean:=false;
 gross numeric:=0; qty numeric; price numeric; rate numeric; reduction numeric; cut numeric; extra numeric; net numeric:=0; tax numeric:=0;
 base numeric; vat numeric; cost numeric; nr int; delta int; expected numeric; expected_qty numeric; delivered numeric; issued int;
 total numeric:=0; applied numeric:=0; val numeric; used_qty numeric; used_net numeric; used_tax numeric; qty_sum numeric:=0;
 doc text; due date; lines jsonb; ref uuid:=nullif(f->>'original','')::uuid; seen text[]:='{}';
begin
 select * into cfg from books.config where company=c;
 if k is null or k not in ('Sale','Purchase','Receipt','Payment','Sales return','Purchase return','Credit note','Debit note','Contra','Adjustment')
    or d is null or nullif(trim(f->>'reference'),'') is null or nullif(trim(f->>'memo'),'') is null then raise exception 'Choose a type, date, reference and narration'; end if;
 if exists(select from jsonb_each(f) xfield where xfield.key not in ('items','documents','allocations') and jsonb_typeof(xfield.value) not in ('string','number','null'))
   or jsonb_typeof(coalesce(f->'documents','[]'))<>'array' or jsonb_typeof(coalesce(f->'allocations','[]'))<>'array'
   or jsonb_typeof(coalesce(f->'items','[]'))<>'array' then raise exception 'Invalid voucher fields';end if;
 if length(f->>'memo')>400 or length(f->>'notes')>2000 or length(f->>'reference')>100 then raise exception 'Shorten reference or notes'; end if;
 if not exists(select from books.period where company=c and d between starts and ends and not locked) then raise exception 'Financial year locked or missing'; end if;
 for doc in select jsonb_array_elements_text(coalesce(f->'documents','[]')) loop
   if not exists(select from public.documents where company_id=c and id=doc::uuid and not coalesce(is_archived,false)) then raise exception 'Document unavailable'; end if;
 end loop;
 if k not in ('Contra','Adjustment') then
   who:=case when sale then 'Customer' else 'Supplier' end;
   if sale then
     select name,nullif(account_details->>'creditLimit','')::numeric,nullif(account_details->>'creditDays','')::int
       into person,ceiling,term_days from public.customers where company_id=c and id=party_id and (active is not false or k<>'Sale');
   else
     select p.supplier_name,t.ceiling,t.days into person,ceiling,term_days from public.suppliers p
       left join books.terms t on t.company=c and t.supplier=p.id where p.company_id=c and p.id=party_id::uuid;
   end if;
   if person is null then raise exception 'Choose a valid party in this company'; end if;
 else party_id:=null; end if;
 if k in ('Sale','Purchase') then
   if coalesce(f->>'basis','') not in ('Cash','Credit') then raise exception 'Select cash or credit'; end if;
   if not cash then
     due:=coalesce(nullif(f->>'due','')::date,d+coalesce(term_days,0));
     if due<d then raise exception 'Invalid due date'; end if;
   end if;
   if coalesce(jsonb_array_length(f->'items'),0) not between 1 and 40 then raise exception 'Use 1 to 40 items'; end if;
   if sale and src is not null then
     select * into ord from public.orders where company_id=c and id=src for share nowait;
     if not found or ord.status in ('Cancelled','Inquiry') or lower(trim(ord.customer_name))<>lower(trim(person)) then raise exception 'Order or customer mismatch'; end if;
     if exists(select from synchrony.event z where company=c and kind='lock' and data->>'order'=src and data->>'customer' is distinct from party_id)
        then raise exception 'Locked order belongs to another customer'; end if;
     if ord.status not in ('Completed','Delivered') then warning:='Delivery pending. '; must:=true; end if;
   elsif not sale and src is not null then
     if left(src,3)='PO/' then
       select * into po from public.procurement_orders where company_id=c and id=substr(src,4)::uuid;
       if not found or po.status='Cancelled' or coalesce(po.currency,'INR')<>'INR' or po.supplier_id is distinct from party_id::uuid then raise exception 'Invalid supplier purchase order or currency'; end if;
       expected_qty:=po.quantity;expected:=coalesce(po.unit_buy_price,po.unit_purchase_cost)*po.quantity;
       select * into pr from public.procurement_requests where company_id=c and (id=po.request_id or procurement_id=po.procurement_id) order by (id=po.request_id) desc nulls last limit 1;
     else
       select * into pr from public.procurement_requests where company_id=c and procurement_id=src;
       if not found then raise exception 'Purchase request missing'; end if;
       expected_qty:=pr.quantity;expected:=coalesce(pr.unit_buy_price,pr.estimated_purchase_cost)*pr.quantity;
     end if;
     if pr.procurement_id is not null and (pr.status='Cancelled' or coalesce(pr.currency,'INR')<>'INR' or
       (pr.supplier_id is not null and pr.supplier_id<>party_id::uuid) or (pr.supplier_id is null and lower(trim(pr.supplier_name)) is distinct from lower(trim(person))))
       then raise exception 'Supplier or request mismatch'; end if;
     if pr.procurement_id is not null and exists(select from books.voucher b where b.company=c and b.kind='Purchase' and b.state not in ('Cancelled','Reversed')
        and not b.undo and b.calc->>'request'=pr.procurement_id and b.form->>'source'<>src) then raise exception 'Receipt already billed through another source'; end if;
     if coalesce(pr.status in ('Received','Added To Inventory'),false) then delivered:=pr.quantity;
     elsif po.actual_delivery_date is not null or po.status in ('Received','Arrived','Added To Inventory') then delivered:=po.quantity; end if;
   end if;
   cut:=books.amount(coalesce(f->>'discount','0')); extra:=books.amount(coalesce(f->>'charges','0'));
   for x in select value from jsonb_array_elements(f->'items') loop
     qty:=books.amount(x->>'qty',4);price:=books.amount(x->>'price');reduction:=books.amount(coalesce(x->>'discount','0'));
     rate:=books.amount(coalesce(x->>'rate','0'),4); base:=round(qty*price,2)-reduction;
     if qty<=0 or base<=0 or rate>100 or nullif(trim(x->>'name'),'') is null or nullif(trim(x->>'unit'),'') is null then raise exception 'Invalid item, unit, price, discount or rate'; end if;
     gross:=gross+base;qty_sum:=qty_sum+qty;
   end loop;
   if cut>=gross then raise exception 'Discount must be smaller than subtotal'; end if;
   for x in select value from jsonb_array_elements(f->'items') loop
     qty:=(x->>'qty')::numeric;price:=(x->>'price')::numeric;rate:=coalesce((x->>'rate')::numeric,0);
     base:=round(qty*price,2)-coalesce((x->>'discount')::numeric,0);
     reduction:=round((applied+base)*cut/gross,2)-round(applied*cut/gross,2);
     applied:=applied+base;base:=base-reduction;
     if base<=0 then raise exception 'Discount exhausts a line'; end if;
     vat:=round(base*rate/100,2);tax:=tax+vat;net:=net+base;
     cost:=0;delta:=0;
     if nullif(x->>'stock','') is not null then
       select * into stock from public.vehicles where company_id=c and id=x->>'stock';
       if not found or stock.id=any(seen) or qty<>trunc(qty) or qty>1000000 or coalesce(stock.purchase_price,0)<=0 or
          lower(x->>'unit') not in ('unit','each','pcs') then raise exception 'Select unique inventory rows with positive unit cost and whole units'; end if;
       seen:=array_append(seen,stock.id);
       cost:=round(stock.purchase_price*qty,2);delta:=-s*qty;
       if sale and src is not null then
         if exists(select from synchrony.hold h where company=c and h.sale=src) then raise exception 'Complete the reserved issue in Synchrony first'; end if;
         select sum((data->>'units')::int) into issued from synchrony.event where company=c and kind='settle' and data->>'order'=src and data->>'stock'=stock.id;
         if issued is not null then
           if issued<>qty then raise exception 'Quantity differs from the issued stock'; end if;
           delta:=0;
         elsif exists(select from synchrony.sale z where company=c and z.sale=src) then raise exception 'Missing Synchrony issue for this stock'; end if;
       elsif not sale and pr.procurement_id is not null then
         if pr.status not in ('Received','Added To Inventory') or stock.linked_procurement_id is distinct from pr.procurement_id
            then raise exception 'Receive goods in Procurement and select the linked inventory row first';end if;
         delta:=0;
       end if;
       if sale then legs:=legs||books.leg('5100',cost)||books.leg('1140',-cost);
       else legs:=legs||books.leg('1140',cost)||books.leg('VAR',base-cost); end if;
     elsif not sale then legs:=legs||books.leg('PURCHASE',base); end if;
     item:=jsonb_build_object('name',x->>'name','unit',x->>'unit','qty',qty::text,'price',price::text,'rate',rate::text,
       'net',base::text,'tax',vat::text,'cost',cost::text,'stock',nullif(x->>'stock',''),'delta',delta,'discount',((qty*price)::numeric(20,2)-base)::text);
     items:=items||item;
   end loop;
   if sale and src is not null and exists(select from synchrony.event e where e.company=c and e.kind='settle' and e.data->>'order'=src and not ((e.data->>'stock')=any(seen))) then
     raise exception 'Include all stock issued against this order'; end if;
   if not sale and pr.procurement_id is not null and pr.status in ('Received','Added To Inventory') and
     exists(select from public.vehicles where company_id=c and linked_procurement_id=pr.procurement_id and not (id=any(seen))) then
     raise exception 'Include the received inventory line';end if;
   total:=net+tax+extra;
   if sale then
     legs:=legs||books.leg('4100',-net-extra)||books.leg('OUTPUT',-tax);
     if src is not null and (ord.quantity<>qty_sum or ord.selling_price<>total) then warning:=warning||'Order quantity or total differs. ';must:=true;end if;
   else
     legs:=legs||books.leg('PURCHASE',extra)||books.leg(case when f->>'eligible'='yes' then 'INPUT' else 'PURCHASE' end,tax);
     if src is not null and (expected is null or expected_qty is distinct from qty_sum or delivered is distinct from qty_sum or
       abs(net-expected)>abs(expected)*cfg.tolerance/100) then
       warning:='Purchase variance. Ordered '||coalesce(expected_qty::text,'unknown')||', received '||coalesce(delivered::text,'unverified')||', expected net '||coalesce(expected::text,'unknown')||'. ';must:=true;
     end if;
     if src is not null and tax>0 then warning:=warning||'Source has no tax breakdown. Verify tax separately. ';must:=true;end if;
   end if;
   if not cash and ceiling is not null and total+coalesce((select sum(books.remaining(c,b.id)) from books.voucher b where b.company=c and b.side=who and b.party=party_id and b.kind=k and b.state='Posted' and not b.undo),0)>ceiling then
     if cfg.credit_policy='Block' then raise exception 'Credit limit exceeded'; end if;
     warning:=warning||'Credit limit exceeded. ';must:=must or cfg.credit_policy='Approve';
   end if;
   legs:=legs||books.leg(case when cash then bank else ctrl end,s*total);
 elsif adj then
   select * into prior from books.voucher where company=c and id=ref and state='Posted' and not undo and branch=f->>'branch'
      and party=party_id and kind=case when sale then 'Sale' else 'Purchase' end and dated<=d;
   if not found then raise exception 'Select a posted invoice for the same party and branch'; end if;
   nr:=(f->>'line')::int;orig:=prior.calc->'items'->nr;
   if nr<0 or orig is null then raise exception 'Select the original item';end if;
   select coalesce(sum((b.calc->'items'->0->>'qty')::numeric),0),coalesce(sum((b.calc->>'net')::numeric),0),coalesce(sum((b.calc->>'tax')::numeric),0)
    into used_qty,used_net,used_tax from books.voucher b where b.company=c and b.original=prior.id and b.state='Posted' and not b.undo and (b.form->>'line')::int=nr;
   qty:=0;cost:=0;delta:=0;
   if k in ('Sales return','Purchase return') then
     qty:=books.amount(f->>'qty',4);
     if qty<=0 or qty+used_qty>(orig->>'qty')::numeric or (orig->>'stock' is not null and qty<>trunc(qty)) then raise exception 'Return exceeds remaining quantity or uses fractional stock'; end if;
     net:=round(((orig->>'net')::numeric-used_net)*qty/((orig->>'qty')::numeric-used_qty),2);
     tax:=round(((orig->>'tax')::numeric-used_tax)*qty/((orig->>'qty')::numeric-used_qty),2);
     if orig->>'stock' is not null then cost:=round((orig->>'cost')::numeric*qty/(orig->>'qty')::numeric,2);delta:=s*qty;end if;
   else
     net:=books.amount(f->>'amount');tax:=books.amount(f->>'tax');
   end if;
   if net+used_net>(orig->>'net')::numeric or tax+used_tax>(orig->>'tax')::numeric then raise exception 'Adjustment exceeds invoice line'; end if;
   total:=net+tax;
   items:=jsonb_build_array(orig||jsonb_build_object('qty',qty::text,'net',net::text,'tax',tax::text,'delta',delta,'cost',cost::text,'discount','0'));
   if sale then legs:=legs||books.leg('4100',net)||books.leg('OUTPUT',tax)||books.leg('5100',-cost)||books.leg('1140',cost);
   else
     if orig->>'stock' is not null then legs:=legs||books.leg('1140',-cost)||books.leg('VAR',cost-net);
     else legs:=legs||books.leg('PURCHASE',-net); end if;
     legs:=legs||books.leg(case when prior.form->>'eligible'='yes' then 'INPUT' else 'PURCHASE' end,-tax);
   end if;
   legs:=legs||books.leg(case when prior.form->>'basis'='Cash' then prior.form->>'cash' else ctrl end,-s*total);
 elsif k in ('Receipt','Payment') then
   total:=books.amount(f->>'amount');
   if f->>'funding'='Apply advance' and ref is null then raise exception 'Select an advance';end if;
   if jsonb_array_length(f->'allocations')>60 then raise exception 'Use up to 60 allocations';end if;
   for x in select value from jsonb_array_elements(f->'allocations') loop
     val:=books.amount(x->>'amount');
     select * into v from books.voucher where company=c and id=(x->>'invoice')::uuid and dated<=d and branch=f->>'branch'
        and state='Posted' and not undo and kind=case when sale then 'Sale' else 'Purchase' end and party=party_id;
     if not found or val<=0 or v.id::text=any(seen) or val>books.remaining(c,v.id) then raise exception 'Invalid allocation or amount exceeds open invoice'; end if;
     seen:=array_append(seen,v.id::text);applied:=applied+val;
   end loop;
   if applied>total then raise exception 'Allocations exceed payment'; end if;
   if ref is not null then
     if applied<>total or not exists(select from books.voucher b where b.company=c and b.id=ref and b.kind=k and b.party=party_id
       and b.branch=f->>'branch' and b.original is null and b.dated<=d and b.state='Posted' and not b.undo and books.remaining(c,b.id)>=applied)
       then raise exception 'Invalid advance application'; end if;
     legs:=legs||books.leg(adv,s*total);
   else legs:=legs||books.leg(bank,s*total); end if;
   legs:=legs||books.leg(ctrl,-s*applied)||books.leg(adv,-s*(total-applied));
 else
   total:=books.amount(f->>'amount');
   if k='Contra' and (not books.cash(c,f->>'debit') or not books.cash(c,f->>'credit')) then raise exception 'Select cash or bank accounts';end if;
   legs:=legs||books.leg(f->>'debit',total)||books.leg(f->>'credit',-total);
 end if;
 if ((k in ('Receipt','Payment') and ref is null) or (k in ('Sale','Purchase') and cash)) and
    (not books.cash(c,bank) or not coalesce(f->>'mode'=any(string_to_array(cfg.modes,',')),false))
 then raise exception 'Select a valid payment mode and cash or bank ledger'; end if;
 if total<=0 or total>=1000000000000000 then raise exception 'Invalid voucher total'; end if;
 if exists(select from jsonb_array_elements(legs) e where not exists(select from books.account a where a.company=c and a.code=e->>'code' and not grouping)) then
   raise exception 'Missing ledger mapping'; end if;
 select jsonb_agg(jsonb_build_object('code',acct,'debit',greatest(n,0)::numeric(20,2)::text,'credit',greatest(-n,0)::numeric(20,2)::text) order by acct)
  into lines from (select e->>'code' acct,sum((e->>'n')::numeric) n from jsonb_array_elements(legs) e group by 1) a where n<>0;
 if coalesce(jsonb_array_length(lines),0)<2 then raise exception 'Choose different posting accounts'; end if;
 return jsonb_build_object('total',total::numeric(20,2)::text,'net',net::text,'tax',tax::text,'due',due,'items',items,
    'side',who,'name',person,'lines',lines,'warning',warning,'review',must,'request',pr.procurement_id,
    'applied',case when k in ('Receipt','Payment') then applied::text end);
end $$;

create function books.inventory(c uuid,v books.voucher) returns void language plpgsql set search_path='' as $$
declare x jsonb; change int; r public.vehicles; reserved int;
begin
 for x in select value from jsonb_array_elements(v.calc->'items') order by value->>'stock' loop
   change:=(x->>'delta')::int*case when v.undo then -1 else 1 end;
   if change=0 then continue;end if;
   select * into r from public.vehicles where company_id=c and id=x->>'stock' for update nowait;
   if not found or r.quantity is null or r.status is null or r.status not in ('Available','Sold') or coalesce(r.lifecycle_status,'In Inventory')<>'In Inventory'
     or nullif(r.linked_order_id::text,'') is not null or nullif(r.linked_shipment_id::text,'') is not null
     then raise exception 'Stock row unavailable or assigned'; end if;
   select coalesce(sum(units),0) into reserved from synchrony.hold where company=c and stock=r.id;
   if r.quantity+change<reserved or (r.quantity+change>1 and nullif(trim(r.vin),'') is not null) then raise exception 'Insufficient free units or duplicate VIN'; end if;
   update public.vehicles set quantity=r.quantity+change,status=case when r.quantity+change=0 then 'Sold' else 'Available' end
     where company_id=c and id=r.id;
 end loop;
end $$;

create function books.mutate(c uuid,q jsonb,u uuid,admin boolean) returns jsonb language plpgsql set search_path='' as $$
<<txwrite>>
declare op text:=q->>'op'; nonce uuid:=(q->>'token')::uuid; old_event books.event; cfg books.config; v books.voucher; prev books.voucher;
 f jsonb:=q->'form'; k text:=f->>'kind'; loc text:=coalesce(nullif(f->>'branch',''),'MAIN'); calc jsonb; yr date; d date;
 prefix_code text; n bigint; response jsonb; j uuid; payload jsonb; reason text:=nullif(trim(q->>'reason'),'');
begin
 if nonce is null then raise exception 'Request ID required';end if;
 select * into cfg from books.config where company=c for update;
 if not found or not books.allowed(c,u) then raise exception 'Open company books first';end if;
 select * into old_event from books.event where company=c and token=nonce;
 if found then
   if old_event.actor<>u or old_event.request<>q then raise exception 'Duplicate request ID';end if;
   return old_event.result;
 end if;
 if op in ('settings','series','terms','approve','reject','reverse') and not admin then raise exception 'Administrator required';end if;
 if op in ('edit','submit','approve','reject','cancel','post','reverse') then
   select * into v from books.voucher where company=c and id=(q->>'id')::uuid;
   if not found or v.version is distinct from (q->>'version')::int then raise exception 'Voucher changed. Refresh before continuing'; end if;
   if not admin and v.branch<>'MAIN' then raise exception 'Branch administrator required';end if;
   if op<>'reverse' and not exists(select from books.period where company=c and starts=v.fy and not locked) then raise exception 'Financial year locked';end if;
 end if;
 case op
 when 'settings' then
   if length(trim(q->>'modes')) not between 1 and 240 or ''=any(string_to_array(q->>'modes',',')) then raise exception 'List payment modes';end if;
   update books.config set modes=q->>'modes',credit_policy=q->>'policy',tolerance=books.amount(q->>'tolerance') where company=c;
 when 'series' then
   if q->>'kind' not in ('Sale','Purchase','Receipt','Payment','Sales return','Purchase return','Credit note','Debit note','Contra','Adjustment','Reversal') then raise exception 'Invalid series';end if;
   insert into books.series values(c,upper(trim(q->>'branch')),q->>'kind',upper(trim(q->>'prefix')))
    on conflict(company,branch,kind) do update set prefix=excluded.prefix;
 when 'terms' then
   if not exists(select from public.suppliers where company_id=c and id=(q->>'supplier')::uuid) then raise exception 'Unknown supplier';end if;
   insert into books.terms values(c,(q->>'supplier')::uuid,(q->>'days')::int,nullif(q->>'limit','')::numeric)
     on conflict(company,supplier) do update set days=excluded.days,ceiling=excluded.ceiling;
 when 'save','edit','reverse' then
   if op='reverse' then
     if v.state<>'Posted' or v.undo or reason is null then raise exception 'Select posted voucher and give a reversal reason';end if;
     prev:=v;v:=null;k:='Reversal';loc:=prev.branch;
     f:=jsonb_build_object('kind',k,'branch',loc,'dated',q->>'dated','reference','Reverse '||prev.number,'memo',reason,'original',prev.id,'party',prev.party);
     calc:=prev.calc||jsonb_build_object('review',false,'warning','','lines',(select jsonb_agg(jsonb_build_object('code',l->>'code','debit',l->>'credit','credit',l->>'debit')) from jsonb_array_elements(prev.calc->'lines') l));
     if (q->>'dated')::date<prev.dated then raise exception 'Reversal precedes original';end if;
   else
     if not admin and (loc<>'MAIN' or (k='Purchase' and nullif(f->>'source','') is null)) then raise exception 'Direct purchases and additional branches require an administrator';end if;
     f:=f||jsonb_build_object('branch',loc);
     if k not in ('Receipt','Payment') then f:=f-'allocations';end if;
     if k not in ('Purchase','Sale') then f:=f-'source'-'items'-'charges';end if;
     if k not in ('Receipt','Payment','Sales return','Purchase return','Debit note','Credit note') then f:=f-'original';end if;
     calc:=books.calculate(c,f);
   end if;
   d:=(f->>'dated')::date;
   select starts into yr from books.period where company=c and d between starts and ends and not locked;
   if not found then raise exception 'Financial year locked or missing'; end if;
   if op='edit' then
     if v.state<>'Draft' or v.undo or v.kind<>k or v.fy<>yr or v.branch<>loc or (v.maker<>u and not admin) then raise exception 'Only same-series drafts may be edited by their maker or administrator';end if;
     update books.voucher set form=f,calc=txwrite.calc,dated=d,reference=trim(f->>'reference'),party=nullif(f->>'party',''),name=txwrite.calc->>'name',
       original=nullif(f->>'original','')::uuid,due=(txwrite.calc->>'due')::date,total=(txwrite.calc->>'total')::numeric,required=cfg.approval or (txwrite.calc->>'review')::boolean,
       modified_by=u,version=version+1,changed=clock_timestamp() where company=c and id=v.id returning * into v;
   else
     prefix_code:=case k when 'Sale' then 'INV' when 'Purchase' then 'BILL' when 'Receipt' then 'RC' when 'Payment' then 'PAY'
       when 'Credit note' then 'CN' when 'Debit note' then 'DN' when 'Sales return' then 'SR' when 'Purchase return' then 'PR'
       when 'Contra' then 'CT' when 'Adjustment' then 'ADJ' else 'REV' end;
     insert into books.series values(c,loc,k,prefix_code) on conflict do nothing;
     select prefix into prefix_code from books.series where company=c and branch=loc and kind=k;
     insert into books.counter as ct values(c,loc,k,yr,1) on conflict(company,branch,kind,fy) do update set number=ct.number+1 returning number into n;
     insert into books.voucher(company,kind,branch,fy,number,dated,reference,side,party,name,due,total,state,maker,modified_by,required,form,calc,original,undo)
       values(c,k,loc,yr,loc||'/'||prefix_code||'/'||extract(year from yr)::text||'/'||lpad(n::text,greatest(5,length(n::text)),'0'),d,
       trim(f->>'reference'),calc->>'side',nullif(f->>'party',''),calc->>'name',(calc->>'due')::date,(calc->>'total')::numeric,'Draft',u,u,
       cfg.approval or (calc->>'review')::boolean,f,calc,nullif(f->>'original','')::uuid,op='reverse') returning * into v;
   end if;
 when 'submit','approve','reject','cancel','post' then
   if op='submit' then
     if v.state<>'Draft' then raise exception 'Submit a draft first';end if;
     v.state:='Pending Approval';
   elsif op='approve' then
     if v.state<>'Pending Approval' or u=v.maker or exists(select from books.event e where e.company=c and e.result->>'voucher'=v.id::text and e.actor=u and e.request->>'op'='edit') then raise exception 'Pending voucher and independent approver required';end if;
     v.state:='Approved';v.approved_by:=u;
   elsif op='reject' then
     if v.state<>'Pending Approval' or reason is null then raise exception 'Pending voucher and reason required';end if;
     v.state:='Draft';
   elsif op='cancel' then
     if v.state not in ('Draft','Pending Approval','Approved') or reason is null or (not admin and v.maker<>u) then raise exception 'Invalid cancellation';end if;
     v.state:='Cancelled';
   else
     if v.state not in ('Draft','Approved') or ((v.required or cfg.approval) and v.approved_by is null) then raise exception 'Approval required or already processed';end if;
     if v.approved_by is not null and not books.admin(c,v.approved_by) then raise exception 'Approver authority changed';end if;
     perform 1 from public.vehicles r where r.company_id=c and r.id in (select z->>'stock' from jsonb_array_elements(v.calc->'items') z)
       order by r.id for update nowait;
     if v.undo then
       select * into prev from books.voucher where company=c and id=v.original and state='Posted';
       if not found or exists(select from books.voucher b where b.company=c and b.original=prev.id and b.state='Posted')
          or exists(select from books.allocation a join books.voucher b on b.company=c and b.id=a.payment where a.company=c and a.invoice=prev.id and b.state='Posted')
         then raise exception 'Reverse dependent payments or adjustments first';end if;
       update books.voucher set state='Reversed',version=version+1,modified_by=u,changed=clock_timestamp() where company=c and id=prev.id;
     else
       if books.calculate(c,v.form) is distinct from v.calc then raise exception 'Source data or risk changed. Review the draft again';end if;
     end if;
     if v.kind='Purchase' and nullif(v.form->>'source','') is null and not books.admin(c,v.maker) then raise exception 'Direct purchase authority required'; end if;
     perform books.inventory(c,v);
     payload:=jsonb_build_object('op','draft','token',gen_random_uuid(),'kind','Journal','reference','TX-'||v.id,
       'dated',v.dated,'memo',v.number||' · '||(v.form->>'memo'),'lines',v.calc->'lines');
     j:=(books.write_entry(c,payload,v.maker,books.admin(c,v.maker))->>'id')::uuid;
     if v.approved_by is not null then
       perform books.write_entry(c,jsonb_build_object('op','approve','token',gen_random_uuid(),'id',j),v.approved_by,true);
     end if;
     perform books.write_entry(c,jsonb_build_object('op','post','token',gen_random_uuid(),'id',j),u,admin);
     if v.kind in ('Receipt','Payment') then
       insert into books.allocation select c,v.id,(e->>'invoice')::uuid,(e->>'amount')::numeric from jsonb_array_elements(v.form->'allocations') e;
     end if;
     v.journal:=j;v.state:='Posted';
   end if;
   update books.voucher set state=v.state,approved_by=v.approved_by,journal=v.journal,version=version+1,modified_by=u,changed=clock_timestamp()
     where company=c and id=v.id returning * into v;
 else raise exception 'Unknown voucher command';
 end case;
 response:=jsonb_build_object('voucher',v.id,'number',v.number,'version',v.version,'journal',v.journal,'state',v.state);
 insert into books.event(company,token,actor,request,result) values(c,nonce,u,q,response);
 return response;
end $$;

create index voucher_audit on books.event(company,(result->>'voucher'));
create view books.register with (security_invoker=true) as
 select b.company,b.id,b.number,b.branch,b.kind,b.dated,b.fy,b.reference,b.name,b.side,b.party,b.state,b.due,b.total,b.original,b.undo,b.journal,
  b.form->>'basis' as basis,b.required,b.form->>'mode' as mode
 from books.voucher b
 union all
 select j.company,j.id,'JV/'||extract(year from j.fy)::text||'/'||lpad(j.number::text,greatest(5,length(j.number::text)),'0'),
   'MAIN',j.kind,j.dated,j.fy,j.reference,null,null,null,
   case when exists(select from books.journal r where r.company=j.company and r.original=j.id and r.state='Posted') then 'Reversed' else j.state end,
   null,(select sum(l.debit) from books.line l where l.company=j.company and l.entry=j.id),j.original,j.kind='Reversal',j.id,null,j.needs_approval,null
 from books.journal j where not exists(select from books.voucher b where b.company=j.company and b.journal=j.id);
revoke all on books.register from public,authenticated,anon;

create function books.transactions(c uuid,q jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); admin boolean; op text:=q->>'op'; v books.voucher;
 r jsonb; skip int:=coalesce((q->>'offset')::int,0); pid text:=nullif(q->>'party',''); who text:=q->>'side';
begin
 if u is null or not books.allowed(c,u) then raise exception 'Books access denied'; end if;
 admin:=books.admin(c,u);
 if op is null or length(q::text)>64000 or skip<0 then raise exception 'Invalid request';end if;
 case op
 when 'setup' then
   select jsonb_build_object('admin',admin,'user',u,'approval',cfg.approval,'modes',cfg.modes,'policy',cfg.credit_policy,'tolerance',cfg.tolerance,
    'company',(select name from public.companies where id=c),
    'series',coalesce((select jsonb_agg(to_jsonb(s)-'company') from books.series s where company=c),'[]'),
    'years',(select jsonb_agg(to_jsonb(y)-'company' order by starts desc) from books.period y where company=c),
    'accounts',(select jsonb_agg(jsonb_build_object('code',a.code,'name',a.name,'cash',books.cash(c,a.code)) order by code) from books.account a where company=c and not grouping))
    into r from books.config cfg where cfg.company=c;
   return coalesce(r,'{}');
 when 'orders' then
   select jsonb_agg(x) into r from (select id,procurement_number,supplier_id,item_name,quantity,status,coalesce(unit_buy_price,unit_purchase_cost)::text price
     from public.procurement_orders where company_id=c and supplier_id=pid::uuid and coalesce(currency,'INR')='INR'
     and status<>'Cancelled' order by order_date desc limit 51 offset skip) x;
   return coalesce(r,'[]');
 when 'preview' then return books.calculate(c,q->'form');
 when 'detail' then
   select * into v from books.voucher b where b.company=c and b.id=(q->>'id')::uuid;
   if not found then raise exception 'Voucher not found';end if;
   return (to_jsonb(v)-'company')||jsonb_build_object('total',v.total::text,'remaining',books.remaining(c,v.id)::text,
    'history',(select jsonb_agg(jsonb_build_object('actor',actor,'at',recorded,'action',request->>'op','reason',request->>'reason','form',request->'form','version',result->>'version') order by recorded)
      from books.event where company=c and result->>'voucher'=v.id::text),
    'related',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'number',x.number,'state',x.state,'amount',coalesce(a.amount,x.total)::text,'dated',x.dated))
      from books.voucher x left join books.allocation a on a.company=c and ((a.invoice=v.id and a.payment=x.id) or (a.payment=v.id and a.invoice=x.id))
      where x.company=c and (x.original=v.id or x.id=v.original or a.invoice is not null)),'[]'));
 when 'summary' then
   with live as (select b.*,case when kind in ('Sale','Purchase','Receipt','Payment') then books.remaining(c,b.id) end open_sum
     from books.register b where company=c and (pid is null or (party=pid and side=who)) and not undo and state='Posted')
   select jsonb_build_object(
    'Sales',coalesce(sum(case when kind='Sale' then total when kind in ('Sales return','Credit note') then -total end),0)::text,
    'Purchases',coalesce(sum(case when kind='Purchase' then total when kind in ('Purchase return','Debit note') then -total end),0)::text,
    'Received',coalesce(sum(case when (kind='Receipt' and original is null) or (kind='Sale' and basis='Cash') then total when kind in ('Sales return','Credit note') and (select form->>'basis' from books.voucher where company=c and id=live.original)='Cash' then -total end),0)::text,
    'Paid',coalesce(sum(case when (kind='Payment' and original is null) or (kind='Purchase' and basis='Cash') then total when kind in ('Purchase return','Debit note') and (select form->>'basis' from books.voucher where company=c and id=live.original)='Cash' then -total end),0)::text,
    'Receivables',coalesce(sum(open_sum) filter(where kind='Sale'),0)::text,
    'Payables',coalesce(sum(open_sum) filter(where kind='Purchase'),0)::text,
    'Advances',coalesce(sum(open_sum) filter(where kind in ('Receipt','Payment') and original is null),0)::text,
    'Overdue',coalesce(sum(open_sum) filter(where due<current_date and open_sum>0),0)::text,
    'Due in 7 days',coalesce(sum(open_sum) filter(where due between current_date and current_date+7 and open_sum>0),0)::text,
    'Overdue invoices',count(*) filter(where due<current_date and open_sum>0),
    'Pending approvals',(select count(*) from books.voucher where company=c and state='Pending Approval' and (pid is null or (party=pid and side=who))),
    'terms',case when who='Supplier' then (select jsonb_build_object('days',days,'limit',ceiling::text) from books.terms where company=c and supplier=pid::uuid)
       else (select jsonb_build_object('days',account_details->>'creditDays','limit',account_details->>'creditLimit') from public.customers where company_id=c and id=pid) end)
    into r from live;
   return r;
 when 'list' then
   select jsonb_agg(to_jsonb(x)-'company'||jsonb_build_object('total',x.total::text,'remaining',books.remaining(c,x.id)::text))
   into r from (
     select * from books.register b where company=c and (pid is null or (party=pid and side=who))
     and (nullif(q->>'branch','') is null or branch=q->>'branch')
     and (nullif(q->>'kind','') is null or kind=q->>'kind')
     and (nullif(q->>'state','') is null or state=q->>'state')
     and (nullif(q->>'fy','') is null or fy=nullif(q->>'fy','')::date)
     and dated between coalesce(nullif(q->>'from','')::date,'-infinity') and coalesce(nullif(q->>'to','')::date,'infinity')
     and total>=coalesce(nullif(q->>'min','')::numeric,0) and total<=coalesce(nullif(q->>'max','')::numeric,total)
     and (coalesce(q->>'search','')='' or concat_ws(' ',number,name,reference) ilike '%'||(q->>'search')||'%')
     and (q->>'open' is distinct from 'yes' or books.remaining(c,b.id)>0)
     order by case when q->>'sort'='Oldest' then dated end,case when q->>'sort'='Largest' then total end desc,dated desc,number desc limit 51 offset skip
   ) x;
   return coalesce(r,'[]');
 else return books.mutate(c,q,u,admin);
 end case;
end $$;
create function public.finance_transactions(company uuid,command jsonb) returns jsonb language sql security invoker set search_path='' as $$
 select books.transactions(company,command)
$$;
revoke all on all functions in schema books from public,authenticated,anon;
grant execute on function books.run(uuid,jsonb),books.transactions(uuid,jsonb) to authenticated;
revoke all on function public.finance_transactions(uuid,jsonb) from public,anon;
grant execute on function public.finance_transactions(uuid,jsonb) to authenticated;

-- The existing Synchrony inbox owns read/unread, history and individual delivery.
-- Compute only the caller's permitted finance reminders on inbox sync.
create function books.remind(c uuid,u uuid,r text) returns void language plpgsql set search_path='' as $$
declare can_approve boolean:=books.admin(c,u);
begin
 if not books.allowed(c,u) then return; end if;
 with pending as (
   select b.id,b.number,b.name,b.kind,b.due,b.state,b.calc->>'warning' as warning,books.remaining(c,b.id) as outstanding
   from books.voucher b where b.company=c and ((b.branch='MAIN' or can_approve) and (
     (b.state='Pending Approval' and b.maker<>u and can_approve)
     or (b.state='Approved' and b.maker=u)
     or (b.state='Draft' and b.maker=u and b.calc->>'warning'<>'')
     or (b.state='Posted' and not b.undo and b.kind in ('Sale','Purchase') and b.due<=current_date+7)))
 ), active as (
   select *, 'books/'||id as key,
    case when state='Posted' then case when due<current_date then 'Payment overdue' else 'Payment approaching' end
      when state='Approved' then 'Approved for posting' when state='Draft' then 'Review transaction discrepancy' else 'Approval requested' end as heading
   from pending where state<>'Posted' or outstanding>0
 ), refreshed as (
   insert into public.system_notifications as dest(company_id,recipient_id,notification_type,severity,title,message,linked_module,linked_record_id,action_key,action_info)
    select c,u,'Finance',case when due<current_date or state='Pending Approval' then 'High' else 'Medium' end,kind||' · '||heading,
     concat_ws(' · ',number,name,case when state='Posted' then 'INR '||outstanding else nullif(warning,'') end),
     'Finance',id::text,key,jsonb_build_object('role',r,'department','Finance','state',state,'strength','Required','deadline',due,'voucher',id)
     from active
    on conflict(company_id,recipient_id,action_key) where action_key is not null do update set
     severity=excluded.severity,title=excluded.title,message=excluded.message,action_info=excluded.action_info,
     changed_at=now(),edition=gen_random_uuid(),resolved_at=null,read_at=null
     where (dest.title,dest.message,dest.action_info,dest.severity) is distinct from (excluded.title,excluded.message,excluded.action_info,excluded.severity) or dest.resolved_at is not null
 )
 update public.system_notifications n set resolved_at=now(),changed_at=now(),edition=gen_random_uuid()
  where n.company_id=c and n.recipient_id=u and n.action_key like 'books/%' and n.resolved_at is null
    and not exists(select from active a where a.key=n.action_key);
end $$;
revoke all on function books.remind(uuid,uuid,text) from public,authenticated,anon;

-- Preserve the deployed journal delivery implementation and abort on incompatible versions.
do $$
declare s text;
begin
 s:=pg_get_functiondef('synchrony.deliver(uuid,jsonb)'::regprocedure);
 if position('d.action_key is not null and d.resolved_at is null' in s)=0 then raise exception 'Review Synchrony delivery compatibility';end if;
 execute replace(s,'d.action_key is not null and d.resolved_at is null','d.action_key is not null and d.action_key not like ''books/%'' and d.resolved_at is null');
 s:=pg_get_functiondef('synchrony.inbox(uuid,jsonb)'::regprocedure);
 if position('if mode=''preference''' in s)=0 or position('not dirty and action_info->>''role''=r' in s)=0 then raise exception 'Review inbox compatibility';end if;
 s:=replace(s,'if mode=''preference''','if not dirty then perform books.remind(c,u,r); end if; if mode=''preference''');
 s:=replace(s,'not dirty and action_info->>''role''=r','not dirty and action_info->>''role''=r and (action_key not like ''books/%'' or books.allowed(c,u))');
 s:=replace(s,'and action_key is not null and action_info','and action_key is not null and (action_key not like ''books/%'' or books.allowed(c,u)) and action_info');
 execute s;
end $$;
