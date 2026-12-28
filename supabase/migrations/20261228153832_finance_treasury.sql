-- Treasury is a subledger reader. Only books.mutate / write_entry can post.
alter table books.config add column bands int[] not null default '{30,60,90}',
 add column window_days int not null default 3 check(window_days between 0 and 31),
 add column stale_days int not null default 30 check(stale_days between 1 and 365),
 add column large_due numeric(20,2) check(large_due>0);
create table books.wallet(
 company uuid,code text,bank text,category text,last4 text check(last4 ~ '^[0-9]{4}$'),location text,
 restricted boolean not null,active boolean not null,ceiling numeric(20,2) check(ceiling>0),
 primary key(company,code),foreign key(company,code) references books.account);
create table books.plan(
 company uuid,invoice uuid,id uuid default gen_random_uuid(),actor uuid not null,stamp timestamptz default clock_timestamp(),
 status text not null,expected date,follow date,employee text,note text not null,priority text not null,
 primary key(company,id),foreign key(company,invoice) references books.voucher);
create index plan_latest on books.plan(company,invoice,stamp desc);
create table books.statement(
 company uuid,id uuid default gen_random_uuid(),code text,starts date not null,ends date not null,
 opening numeric(20,2) not null,closing numeric(20,2) not null,maker uuid not null,
 reviewer uuid,finished timestamptz,book numeric(20,2),version int default 1,
 primary key(company,id),foreign key(company,code) references books.wallet,check(ends>=starts));
create index bank_period on books.statement(company,code,ends desc);
create table books.movement(
 company uuid,sheet uuid,row_no int,dated date not null,valued date,ref text,details text,
 amount numeric(20,2) not null,review text,
 primary key(company,sheet,row_no),foreign key(company,sheet) references books.statement);
create table books.pairing(
 company uuid,sheet uuid,row_no int,entry uuid,position smallint,actor uuid not null,
 primary key(company,entry,position),foreign key(company,entry,position) references books.line,
 foreign key(company,sheet,row_no) references books.movement);
create index pair_row on books.pairing(company,sheet,row_no);
create table books.treasury_log(
 company uuid references books.config,token uuid,actor uuid not null,stamp timestamptz default clock_timestamp(),
 request jsonb not null,result jsonb not null,primary key(company,token));
create index sheet_log on books.treasury_log(company,(result->>'sheet'),stamp desc);
do $$ declare t text;
begin
 foreach t in array array['wallet','plan','statement','movement','pairing','treasury_log'] loop
 execute format('alter table books.%I enable row level security',t);
 execute format('revoke all on books.%I from public,anon,authenticated',t);
 end loop;
end $$;

create view books.tree with (security_invoker=true) as
 with recursive hierarchy as (
 select company,code,code root from books.account where code in ('1100','2100','1110','1120')
 union all select a.company,a.code,h.root from hierarchy h join books.account a on a.company=h.company and a.parent=h.code
 ) select * from hierarchy;
create view books.liquid with (security_invoker=true) as
 select a.company,a.code,a.name,h.root='1120' bank,w.bank institution,w.category,w.last4,w.location,w.ceiling,
 coalesce(w.active,true) active,coalesce(w.restricted,false) restricted,w.code is not null configured
 from books.tree h join books.account a using(company,code) left join books.wallet w using(company,code)
 where h.root in ('1110','1120') and not a.grouping;
create view books.flow with (security_invoker=true) as
 select l.company,l.code,l.entry,l.position,l.debit-l.credit amount,j.dated,j.kind journal_kind,j.fy,j.number journal_no,
 coalesce(v.number,j.reference) number,coalesce(v.reference,j.reference) reference,j.memo,v.id voucher,
 coalesce(v.branch,'MAIN') branch,case when v.kind='Contra' then 'Contra' else coalesce(nullif(v.form->>'activity',''),v.kind,j.kind) end activity,
 v.form->>'mode' mode,coalesce(nullif(v.form->>'valueDate',''),j.dated::text) valued,
 p.sheet,p.row_no,s.finished
 from books.line l join books.journal j on j.company=l.company and j.id=l.entry and j.state='Posted'
 left join books.voucher v on v.company=l.company and v.journal=j.id
 left join books.pairing p on p.company=l.company and p.entry=l.entry and p.position=l.position
 left join books.statement s on s.company=l.company and s.id=p.sheet;
revoke all on books.flow,books.liquid,books.tree from public,anon,authenticated;

-- Enforce at the last common posting boundary, including direct GL and reversals.
create function books.guard_liquid() returns trigger language plpgsql set search_path='' as $$
begin
 if new.state='Posted' and old.state<>'Posted' then
  if exists(select from books.line l join books.wallet w using(company,code) where l.company=new.company and l.entry=new.id
     and (not w.active or (w.restricted and (not books.admin(new.company,new.maker) or not books.admin(new.company,auth.uid()))) or exists(
      select from books.statement s where s.company=l.company and s.code=l.code and s.finished is not null and s.ends>=new.dated)))
    then raise exception 'Account restricted, inactive or already reconciled';end if;
  if new.approver is null and exists(select from books.line l join books.wallet w using(company,code)
    where l.company=new.company and l.entry=new.id and w.ceiling is not null group by l.code,w.ceiling having sum(l.credit)>w.ceiling)
    then raise exception 'Cash limit requires independent approval';end if;
 end if;return new;
end $$;
create function books.bank_period_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if new.locked and not old.locked and exists(select from books.statement
  where company=new.company and starts between new.starts and new.ends and finished is null)
 then raise exception 'Resolve open bank statements before locking';end if;
 return new;
end $$;
create trigger bank_year_lock before update of locked on books.period for each row execute function books.bank_period_guard();
create trigger liquid_post before update of state on books.journal for each row execute function books.guard_liquid();

-- Extend the canonical calculation in place, including its existing party, date and amount validation.
do $migration$
declare src text:=pg_get_functiondef('books.calculate(uuid,jsonb)'::regprocedure);
begin
 if position('if applied<>total or not exists' in src)=0 or position('if ref is not null then' in src)=0 then raise exception 'Review allocation rules';end if;
 src:=replace(src,$old$if ref is not null then
     if applied<>total$old$,$new$if f->>'funding'='Refund credit' then
     if applied<>0 or not books.cash(c,bank) or not coalesce(f->>'mode'=any(string_to_array(cfg.modes,',')),false)
       or not exists(select from books.voucher b where b.company=c and b.id=ref and b.kind=case when sale then 'Sale' else 'Purchase' end
       and b.party=party_id and b.branch=f->>'branch' and b.dated<=d and b.state='Posted' and not b.undo
       and -books.remaining(c,b.id)>=books.amount(f->>'amount')
       and not exists(select from books.voucher z where z.company=c and z.journal is not null and z.dated>d and
       (z.original=b.id or z.id in (select payment from books.allocation where company=c and invoice=b.id))))
       then raise exception 'Invalid refund or insufficient invoice credit';end if;
     legs:=legs||books.leg(ctrl,s*total)||books.leg(bank,-s*total);
     must:=true;warning:='Credit refund requires approval';
   elsif f->>'funding'='Refund advance' then
     if applied<>0 or not books.cash(c,bank) or not coalesce(f->>'mode'=any(string_to_array(cfg.modes,',')),false)
       or not exists(select from books.voucher b where b.company=c and b.id=ref and b.kind=k and b.party=party_id
       and b.branch=f->>'branch' and b.original is null and b.dated<=d and b.state='Posted' and not b.undo and books.remaining(c,b.id)>=books.amount(f->>'amount'))
       then raise exception 'Invalid refund or insufficient advance';end if;
     legs:=legs||books.leg(adv,s*total)||books.leg(bank,-s*total);
     must:=true;warning:='Refund requires approval';
   elsif ref is not null then
     if applied<>total$new$);
 src:=replace(src,'legs:=legs||books.leg(ctrl,-s*applied)||books.leg(adv,-s*(total-applied));',$code$if coalesce(f->>'funding','') not in ('Refund advance','Refund credit') then legs:=legs||books.leg(ctrl,-s*applied)||books.leg(adv,-s*(total-applied));end if;$code$);
 if position('Invalid refund' in src)=0 then raise exception 'Review refund support';end if;
 src:=replace(src,'if coalesce(jsonb_array_length(lines),0)<2',$new$
 if nullif(f->>'valueDate','') is not null then perform (f->>'valueDate')::date; end if;
 if exists(select from jsonb_array_elements(lines) e join books.wallet w on w.company=c and w.code=e->>'code'
   where (e->>'credit')::numeric>w.ceiling) then must:=true;warning:=warning||' Cash approval limit.';end if;
 if coalesce(jsonb_array_length(lines),0)<2$new$);
 execute src;
 src:=pg_get_functiondef('books.remaining(uuid,uuid)'::regprocedure);
 if position('sum(r.total)' in src)=0 then raise exception 'Review credit refund balance';end if;
 execute replace(src,'sum(r.total)',$credit$sum(case when r.kind in ('Payment','Receipt') and r.form->>'funding'='Refund credit' then -r.total else r.total end)$credit$);
 src:=pg_get_functiondef('books.transactions(uuid,jsonb)'::regprocedure);

 src:=replace(src,$o$when (kind='Receipt' and original is null)$o$,$n$when kind='Receipt' and exists(select from books.voucher z where z.company=c and z.id=live.id and z.form->>'funding' in ('Refund advance','Refund credit')) then -total when (kind='Receipt' and original is null)$n$);
 src:=replace(src,$o$when (kind='Payment' and original is null)$o$,$n$when kind='Payment' and exists(select from books.voucher z where z.company=c and z.id=live.id and z.form->>'funding' in ('Refund advance','Refund credit')) then -total when (kind='Payment' and original is null)$n$);
 execute src;
end $migration$;

-- Accounting-date reconstruction. Reversals take effect on their own voucher dates.
create function books.positions(c uuid,d date) returns table(
 id uuid,number text,kind text,branch text,dated date,fy date,reference text,side text,party text,name text,due date,
 total numeric,paid numeric,adjusted numeric,balance numeric,advance numeric,movement numeric,days int,late int,
 status text,expected date,follow date,employee text,note text,priority text,plan_id uuid,actor uuid,settlement_days numeric)
 language sql stable set search_path='' as $$
 with live as materialized (
 select v.* from books.voucher v where v.company=c and v.journal is not null and v.dated<=d and v.side is not null and not v.undo
 and not exists(select from books.voucher r where r.company=c and r.original=v.id and r.undo and r.journal is not null and r.dated<=d)
 ), payments as (
 select a.invoice,sum(a.amount) applied,max(p.dated) settled from books.allocation a join live p on p.id=a.payment
 where a.company=c group by a.invoice
 ), used as (select payment,sum(amount) n from books.allocation where company=c group by payment),
 offsets as (select original,sum(case when kind in ('Receipt','Payment') and form->>'funding'='Refund credit' then -total else total end) n from live group by original),
 data as (
 select v.*,v.kind in ('Sale','Purchase') bill,v.kind in ('Receipt','Payment') tender,v.form->>'basis'='Cash' cash,
 coalesce(p.applied,0) applied,p.settled,coalesce(o.n,0) adj,coalesce(u.n,0) used,b.form->>'basis'='Cash' cash_return
 from live v left join payments p on p.invoice=v.id left join offsets o on o.original=v.id
 left join used u on u.payment=v.id left join live b on v.original=b.id
 ), totals as (
 select x.*,case when bill and not cash then total-applied-adj else 0 end bal from data x
 )
 select x.id,x.number,x.kind,x.branch,x.dated,x.fy,x.reference,x.side,x.party,x.name,x.due,
 x.total,case when bill and cash then x.total else applied end,adj,bal,
 case when tender and x.original is null then x.total-used-adj else 0 end,
 case when tender and x.original is null or bill and cash then x.total
 when tender and x.form->>'funding' in ('Refund advance','Refund credit') or not tender and cash_return then -x.total else 0 end,
 d-x.dated,greatest(d-x.due,0),
 case when bill and bal=0 then 'Settled' else coalesce(h.status,case when bal<0 then 'Credit' when x.due<d then 'Overdue'
 when applied>0 then 'Partial' else 'Not contacted' end) end,
 h.expected,h.follow,h.employee,h.note,h.priority,h.id,h.actor,
 case when bill and not cash and bal=0 and applied>0 then (settled-x.dated)::numeric end
 from totals x left join lateral (select * from books.plan z where z.company=c and z.invoice=x.id and z.stamp::date<=d order by stamp desc limit 1) h on true
$$;

create function books.capital(c uuid,d date) returns jsonb language sql stable set search_path='' as $$
 with current_items as materialized (select * from books.positions(c,d)),
 beginning as (select side,sum(balance) opening from books.positions(c,d-90) group by side),
 by_party as (select side,party,sum(balance) bal,sum(advance) unapplied,
 sum(balance) filter(where late>0 and balance>0) overdue,sum(balance) filter(where due between d and d+7 and balance>0) soon,
 sum(total) filter(where due is not null and dated>d-90) billed,
 sum(movement) filter(where dated>d-30) recent,sum(movement) filter(where dated between d-59 and d-30) previous,
 sum(paid) filter(where due is not null and dated>d-90) collected
 from current_items group by side,party),
 metrics as (select side,sum(bal) outstanding,sum(unapplied) advances,sum(overdue) overdue,sum(soon) soon,
 round(100*max(greatest(bal,0))/nullif(sum(greatest(bal,0)),0),1) concentration,
 sum(recent) recent,sum(previous) previous,round(100*sum(collected)/nullif(sum(billed),0),1) efficiency,
 case when (select sum(least(ends,d)-greatest(starts,d-90)+1) from books.period where company=c and starts<=d and ends>=d-90)=91 and coalesce(max(opening),0)+sum(bal)>=0 then
 round(45*(coalesce(max(opening),0)+sum(bal))/nullif(sum(billed),0),1) end duration
 from by_party left join beginning using(side) group by side),
 gl as (select sum(amount) filter(where root in ('1100','2100')) capital,
 sum(amount) filter(where root='1110') cash,sum(amount) filter(where root='1120') bank,
 count(*) filter(where root='1120' and finished is null and journal_kind<>'Opening') pending,
 sum(amount) filter(where root='1100' and f.code='1140') stock,
 sum(amount) filter(where root='1100' and f.code='1140' and dated<=d-90) initial
 from books.flow f join books.tree t using(company,code) where f.company=c and dated<=d),
 cycle as (select (select duration from metrics where side='Customer')-(select duration from metrics where side='Supplier')
 +round(45*(stock+initial)/nullif(greatest((select sum(amount) from books.flow where company=c and code='5100' and dated between d-89 and d),0),0),1) days from gl)
 select jsonb_build_object('Net working capital',coalesce(capital,0)::text,'Cash books',coalesce(cash,0)::text,'Bank books',coalesce(bank,0)::text,
 'Bank lines awaiting reconciliation',pending,'Cash conversion days',(select days from cycle),
 'parties',(select jsonb_object_agg(side,jsonb_build_object('Outstanding',outstanding::text,'Overdue',coalesce(overdue,0)::text,
 'Due within 7 days',coalesce(soon,0)::text,'Unallocated',advances::text,'Largest share %',concentration,
 'Last 30 days',coalesce(recent,0)::text,'Prior 30 days',coalesce(previous,0)::text,'90-day bills paid %',efficiency,'Days',duration)) from metrics))
 from gl
$$;

create view books.progress with (security_invoker=true) as
 select m.*,coalesce(p.linked,0) linked,p.links,
 case when s.finished is not null then 'Reconciled' when review is not null then 'Under review'
 when linked=m.amount then 'Matched' when linked is null then 'Unmatched in books' else 'Partially matched' end status
 from books.movement m join books.statement s on s.company=m.company and s.id=m.sheet
 left join lateral (select sum(l.debit-l.credit) linked,jsonb_agg(jsonb_build_object('entry',l.entry,'position',l.position,'amount',(l.debit-l.credit)::text,
 'reference',j.reference,'actor',p.actor)) links from books.pairing p join books.line l using(company,entry,position)
 join books.journal j on j.company=l.company and j.id=l.entry where p.company=m.company and p.sheet=m.sheet and p.row_no=m.row_no) p on true;
revoke all on books.progress from public,anon,authenticated;
create function books.signed_amount(v text) returns numeric language plpgsql immutable set search_path='' as $$
begin
 if v is null or v !~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then raise exception 'Invalid statement amount';end if;
 return v::numeric;
end $$;

-- Include the original and the reversing voucher. AR and AP control movements
-- include deposits/prepayments so applying an advance does not count twice.
create function books.party_statement(c uuid,q jsonb,d date) returns jsonb language sql stable set search_path='' as $$
 with events as (
 select v.id,v.party,v.name,v.branch,v.number,v.kind,v.dated,v.fy,v.reference,v.total,j.number sequence,
 coalesce(sum(case when v.side='Customer' then l.debit-l.credit else l.credit-l.debit end)
 filter(where l.code in ('AR','AP','DEPOSIT','PREPAY')),0) change
 from books.voucher v join books.journal j on j.company=c and j.id=v.journal
 join books.line l on l.company=c and l.entry=v.journal where v.company=c and v.side=q->>'side' and v.dated<=d
 and (nullif(q->>'party','') is null or v.party=q->>'party') and (nullif(q->>'branch','') is null or v.branch=q->>'branch')
 group by v.company,v.id,j.number
 ), running as (
 select *,sum(change) over(partition by party order by dated,sequence,id) balance from events
 ), page as (
 select * from running where dated>=coalesce(nullif(q->>'from','')::date,dated) and fy=coalesce(nullif(q->>'fy','')::date,fy)
 order by dated,sequence,id limit 51 offset coalesce((q->>'offset')::int,0))
 select jsonb_build_object('rows',jsonb_agg(to_jsonb(p)||jsonb_build_object('total',total::text,'change',change::text,'balance',balance::text))) from page p
$$;

create function books.party_report(c uuid,q jsonb,d date,bands int[]) returns jsonb language sql stable set search_path='' as $$
 with directory as (
 select id::text party,name,nullif(account_details->>'creditLimit','')::numeric lim,nullif(account_details->>'creditDays','')::int terms
 from public.customers where company_id=c and q->>'side'='Customer'
 union all select s.id::text,s.supplier_name,t.ceiling,t.days from public.suppliers s left join books.terms t on t.company=c and t.supplier=s.id
 where s.company_id=c and q->>'side'='Supplier'
 ), ledger as materialized (
 select x.*,case when balance<=0 then null when late=0 then 0 when late<=bands[1] then 1 when late<=bands[2] then 2 when late<=bands[3] then 3 else 4 end bucket,
 case when kind in ('Receipt','Payment') then case when advance>0 then 'Unallocated' else 'Applied' end
 when balance=0 then 'Settled' when balance<0 then 'Credit' when paid>0 then 'Partial' else 'Unpaid' end payment
 from books.positions(c,d) x where side=q->>'side' and (nullif(q->>'party','') is null or party=q->>'party')
 and (nullif(q->>'branch','') is null or branch=q->>'branch')
 ), filtered as materialized (
 select * from ledger where dated>=coalesce(nullif(q->>'from','')::date,dated)
 and fy=coalesce(nullif(q->>'fy','')::date,fy)
 and total between coalesce(nullif(q->>'min','')::numeric,0) and coalesce(nullif(q->>'max','')::numeric,total)
 and (nullif(q->>'status','') is null or q->>'status' in (payment,status))
 and case q->>'report' when 'Outstanding' then balance<>0 when 'Overdue' then late>0 and balance>0
 when 'Upcoming' then due between d and d+7 and balance>0 when 'Advances' then advance>0
 when 'Plans' then plan_id is not null when 'Invoices' then kind in ('Sale','Purchase') else true end
 ), grouped as (
 select z.party,z.name,z.lim,z.terms,sum(total) filter(where kind in ('Sale','Purchase')) billed,sum(movement) paid,
 sum(balance) outstanding,sum(advance) advances,max(dated) filter(where movement>0) last_payment,round(avg(settlement_days),1) avg_days,
 sum(balance) filter(where bucket>0) overdue,sum(balance) filter(where bucket=0) current_due
 from directory z left join ledger using(party) where (nullif(q->>'party','') is null or z.party=q->>'party')
 and (nullif(q->>'search','') is null or z.name ilike '%'||(q->>'search')||'%') group by z.party,z.name,z.lim,z.terms
 ), pages as (
 select jsonb_build_object('party',party,'name',name,'billed',coalesce(billed,0)::text,'paid',coalesce(paid,0)::text,
 'outstanding',coalesce(outstanding,0)::text,'overdue',coalesce(overdue,0)::text,'not_due',coalesce(current_due,0)::text,
 'unallocated',coalesce(advances,0)::text,'last_payment',last_payment,'average_days',avg_days,'terms',terms,'limit',lim::text,
 'available',(lim-coalesce(outstanding,0))::text,'use_pct',round(100*coalesce(outstanding,0)/nullif(lim,0),1)) obj,
 name sortkey,party seq from grouped where q->>'report'='Profiles'
 union all
 select to_jsonb(f)||jsonb_build_object('total',total::text,'balance',balance::text,'paid',paid::text,'adjusted',adjusted::text,
 'advance',advance::text,'movement',movement::text),dated::text,number from filtered f where q->>'report' not in ('Profiles','Ageing')
 union all
 select jsonb_build_object('name',max(name),'party',party,'branch',branch,'bucket',bucket,'balance',sum(balance)::text),party,branch||bucket
 from filtered where q->>'report'='Ageing' and bucket is not null group by party,branch,bucket
 order by 2,3 limit 51 offset coalesce((q->>'offset')::int,0)
 )
 select jsonb_build_object('rows',(select jsonb_agg(obj order by sortkey,seq) from pages),'ageing',(select jsonb_object_agg(bucket,n::text)
 from (select bucket,sum(balance) n from filtered where bucket is not null group by bucket) t))
$$;

create function books.bank_report(c uuid,q jsonb,d date,admin boolean) returns jsonb language sql stable set search_path='' as $$
 with wallets as (select a.*,s.ends,s.closing,s.finished from books.liquid a left join lateral (
 select * from books.statement where company=c and code=a.code and finished is not null and ends<=d order by ends desc limit 1) s on true
 where a.company=c and (admin or not a.restricted)),
 movements as materialized (
 select f.*,w.bank,(journal_kind='Opening' or dated<nullif(q->>'from','')::date or fy<nullif(q->>'fy','')::date) initial
 from books.flow f join wallets w using(company,code) where f.company=c and f.dated<=d
 ), totals as (
 select code,min(dated) filter(where journal_kind='Opening') opened,sum(amount) filter(where journal_kind='Opening') original,
 sum(amount) filter(where initial) opening,sum(amount) filter(where not coalesce(initial,false) and amount>0) incoming,
 -sum(amount) filter(where not coalesce(initial,false) and amount<0) outgoing,sum(amount) balance,
 sum(amount) filter(where activity='Contra' and not coalesce(initial,false)) transfers,
 count(*) filter(where finished is null and journal_kind<>'Opening') pending
 from movements group by code),
 page as (
 select f.*,case when not bank then null when journal_kind='Opening' then 'Opening' when finished is not null then 'Reconciled'
 when sheet is null then 'Unmatched in statement' else 'Linked' end status from movements f
 where code=q->>'code' and dated>=coalesce(nullif(q->>'from','')::date,dated) and fy=coalesce(nullif(q->>'fy','')::date,fy)
 and branch=coalesce(nullif(q->>'branch',''),branch) and (nullif(q->>'activity','') is null or activity=q->>'activity')
 and (q->>'pending' is distinct from 'yes' or (finished is null and journal_kind<>'Opening'))
 order by dated desc,journal_no desc,position limit 51 offset coalesce((q->>'offset')::int,0))
 select jsonb_build_object('accounts',(select jsonb_agg((to_jsonb(w)-'company')||jsonb_build_object('ceiling',w.ceiling::text,
 'closing',w.closing::text,'opening',coalesce(opening,0)::text,'original',original::text,'opened',opened,
 'incoming',coalesce(incoming,0)::text,'outgoing',coalesce(outgoing,0)::text,'transfers',coalesce(transfers,0)::text,
 'balance',coalesce(balance,0)::text,'pending',coalesce(pending,0)) order by w.code) from wallets w left join totals using(code)),
 'rows',(select jsonb_agg((to_jsonb(p)-'company')||jsonb_build_object('amount',p.amount::text)) from page p))
$$;

create function books.sheet_report(c uuid,s books.statement,q jsonb,tolerance int) returns jsonb language sql stable set search_path='' as $$
 with ledger as materialized (select * from books.flow where company=c and code=s.code and dated<=s.ends),
 unpaired as (select * from ledger where sheet is null and journal_kind<>'Opening'),
 rows as materialized (select * from books.progress where company=c and sheet=s.id),
 target as (select * from rows where row_no=(q->>'row')::int),
 candidates as (
 select l.*,l.amount=t.amount-t.linked and abs(l.dated-t.dated)<=tolerance suggested,
 (lower(l.reference)=lower(t.ref))::int+coalesce((position(lower(l.memo) in lower(t.details))>0)::int,0) score
 from unpaired l cross join target t where l.amount*t.amount>0 and abs(l.amount)<=abs(t.amount-t.linked)
 order by suggested desc,score desc nulls last,abs(l.dated-t.dated),l.entry,l.position limit 51 offset coalesce((q->>'offset')::int,0))
 select jsonb_build_object('book',coalesce(sum(amount),0)::text,'difference',(s.closing-coalesce(sum(amount),0))::text,
 'deposits',(select coalesce(sum(amount),0)::text from unpaired where amount>0),
 'withdrawals',(select coalesce(-sum(amount),0)::text from unpaired where amount<0),
 'pending',(select jsonb_agg((to_jsonb(l)-'company')||jsonb_build_object('amount',l.amount::text)) from
  (select * from unpaired order by dated,entry,position limit 51 offset coalesce((q->>'bookOffset')::int,0)) l),
 'unmatched',(select count(*) from unpaired),'matched',(select count(*) from rows where status in ('Matched','Reconciled')),
 'rows',(select jsonb_agg((to_jsonb(m)-'company')||jsonb_build_object('linked',linked::text,'amount',amount::text) order by row_no) from rows m),
 'candidates',(select jsonb_agg((to_jsonb(l)-'company')||jsonb_build_object('amount',l.amount::text)) from candidates l),
 'history',(select jsonb_agg(to_jsonb(a)) from (select stamp,actor,request->>'op' operation,request->>'reason' reason,request->>'row' row_no,
 request->>'lines' links from books.treasury_log where company=c and result->>'sheet'=s.id::text order by stamp desc limit 51 offset coalesce((q->>'historyOffset')::int,0)) a))
 from ledger
$$;

create function books.treasury(c uuid,q jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u uuid:=auth.uid();admin boolean;op text:=q->>'op';d date:=coalesce(nullif(q->>'to','')::date,current_date);
 cfg books.config;acct text:=q->>'code';a books.liquid;s books.statement;m books.movement;
 v books.voucher;h books.plan;prior books.treasury_log;nonce uuid:=(q->>'token')::uuid;
 res jsonb:='{}';info jsonb;x jsonb;n int:=0;running numeric;amt numeric;deb numeric;cr numeric;
 why text:=nullif(trim(q->>'reason'),'');skip int:=coalesce((q->>'offset')::int,0);start_day date;
begin
 if u is null or not books.allowed(c,u) then raise exception 'Books access denied';end if;
 admin:=books.admin(c,u);
 if op is null or length(q::text)>250000 or skip<0 or not isfinite(d) then raise exception 'Invalid request';end if;
 select * into cfg from books.config where company=c;
 case op
 when 'setup' then return jsonb_build_object('admin',admin,'user',u,'bands',cfg.bands,'tolerance',cfg.window_days,'stale',cfg.stale_days,
 'large',cfg.large_due::text,'years',(select jsonb_agg(to_jsonb(y)-'company' order by starts desc) from books.period y where company=c),
 'branches',(select jsonb_agg(distinct branch) from books.series where company=c),
 'people',(select jsonb_agg(jsonb_build_object('id',id,'name',coalesce(to_jsonb(e)->>'name',email,id::text))) from public.employees e where company_id=c and status='Active'));
 when 'capital' then return books.capital(c,d);
 when 'parties' then
   if q->>'report'='Statement' then return books.party_statement(c,q,d);end if;
   return books.party_report(c,q,d,cfg.bands);
 when 'accounts' then return books.bank_report(c,q,d,admin);
 when 'history' then return jsonb_build_object('rows',(select jsonb_agg(to_jsonb(z)-'company') from (
 select * from books.plan where company=c and invoice=(q->>'invoice')::uuid order by stamp desc limit 51 offset skip) z));
 when 'sheets','sheet' then
   if not exists(select from books.liquid where company=c and code=acct and (admin or not restricted)) then raise exception 'Account access denied';end if;
   if op='sheets' then return jsonb_build_object('rows',(select jsonb_agg((to_jsonb(z)-'company')||jsonb_build_object('opening',z.opening::text,'closing',z.closing::text,'book',z.book::text))
     from (select * from books.statement where company=c and code=acct order by ends desc limit 51 offset skip) z));end if;
   select * into strict s from books.statement where company=c and code=acct and id=(q->>'sheet')::uuid;
   return books.sheet_report(c,s,q,cfg.window_days)||jsonb_build_object('version',s.version,'finished',s.finished,'starts',s.starts,'ends',s.ends,
    'opening',s.opening::text,'closing',s.closing::text,'maker',s.maker,'reviewer',s.reviewer);
 else null;
 end case;
 select * into strict cfg from books.config where company=c for update;
 if nonce is null then raise exception 'Missing request token';end if;
 select * into prior from books.treasury_log where company=c and token=nonce;
 if found then
  if prior.actor<>u or prior.request<>q then raise exception 'Conflicting retry';end if;
  return prior.result;
 end if;
 if not admin and op in ('policy','wallet','finalise','reopen','approvePlan','void') then raise exception 'Administrator required';end if;
 if op='policy' then
   if nullif(q->>'large','') is not null and books.signed_amount(q->>'large')<=0 then raise exception 'Use a positive limit';end if;
   if not ((q->>'first')::int>0 and (q->>'second')::int>(q->>'first')::int and (q->>'third')::int>(q->>'second')::int)
     or q->>'first' is null or q->>'second' is null or q->>'third' is null then raise exception 'Use three increasing positive ages';end if;
   update books.config set bands=array[(q->>'first')::int,(q->>'second')::int,(q->>'third')::int],window_days=(q->>'tolerance')::int,
    stale_days=(q->>'stale')::int,large_due=nullif(q->>'large','')::numeric where company=c;
 elsif op in ('plan','approvePlan') then
   select * into v from books.voucher where company=c and id=(q->>'invoice')::uuid and state='Posted' and kind in ('Sale','Purchase') and not undo;
   if not found or (v.branch<>'MAIN' and not admin) or books.remaining(c,v.id)<=0 then raise exception 'Open authorised invoice required';end if;
   if exists(select from books.period where company=c and starts=v.fy and locked) then raise exception 'Year locked';end if;
   select * into h from books.plan where company=c and invoice=v.id order by stamp desc limit 1;
   if h.id is distinct from nullif(q->>'latest','')::uuid then raise exception 'Plan changed. Refresh';end if;
   if op='approvePlan' then
     if h.id is null or h.status<>'Recommended' or h.actor=u then raise exception 'Independent approval required';end if;
     insert into books.plan(company,invoice,actor,status,expected,follow,employee,note,priority)
     values(c,v.id,u,'Approved',h.expected,h.follow,h.employee,h.note,h.priority);
   else
     if nullif(trim(q->>'note'),'') is null or length(q->>'note')>1000 or coalesce(q->>'priority','') not in ('Normal','High','Urgent')
       or not coalesce(case when v.kind='Purchase' then q->>'status' in ('Recommended','Disputed','On hold')
        else q->>'status' in ('Not contacted','Follow-up required','Promise to pay','Partially collected','Overdue','Disputed','Escalated') end,false)
       or (q->>'status' in ('Recommended','Promise to pay') and nullif(q->>'expected','') is null)
       or (nullif(q->>'employee','') is not null and not exists(select from public.employees where company_id=c and id::text=q->>'employee' and status='Active'))
       then raise exception 'Check employee, notes, status and promised or planned date';end if;
     insert into books.plan(company,invoice,actor,status,expected,follow,employee,note,priority) values
       (c,v.id,u,q->>'status',nullif(q->>'expected','')::date,nullif(q->>'follow','')::date,nullif(q->>'employee',''),q->>'note',q->>'priority');
   end if;
   res:=jsonb_build_object('invoice',v.id);
 else
   select * into a from books.liquid where company=c and code=acct;
   if not found or (a.restricted and not admin) then raise exception 'Account access denied';end if;
   if op='wallet' then
    if nullif(q->>'ceiling','') is not null and books.signed_amount(q->>'ceiling')<=0 then raise exception 'Use a positive limit';end if;
    if (q-'op'-'token'-'code'-'bank'-'category'-'last4'-'location'-'active'-'restricted'-'ceiling')<>'{}' or
     (a.bank and (nullif(trim(q->>'bank'),'') is null or q->>'last4' is null or coalesce(q->>'category','') not in ('Current','Savings','Overdraft','Other')))
     or length(q->>'location')>120 or length(q->>'bank')>100 or (q->>'bank') ~ '[0-9]{5}' then raise exception 'Check bank details. Use last four digits only';end if;
    insert into books.wallet values(c,acct,q->>'bank',q->>'category',q->>'last4',q->>'location',(q->>'restricted')::boolean,
     (q->>'active')::boolean,nullif(q->>'ceiling','')::numeric)
    on conflict(company,code) do update set bank=excluded.bank,category=excluded.category,last4=excluded.last4,location=excluded.location,
     restricted=excluded.restricted,active=excluded.active,ceiling=excluded.ceiling;
   else
    if not a.bank or not a.configured or not a.active then raise exception 'Configure an active bank ledger first';end if;
    if op='import' then
     start_day:=(q->>'starts')::date;
     if q->>'to' is null or not coalesce(jsonb_array_length(q->'rows') between 1 and 300,false) or d<start_day
     or exists(select from books.statement z where z.company=c and z.code=acct and z.ends>=start_day) then raise exception 'Invalid or overlapping statement. Append in date order';end if;
     running:=books.signed_amount(q->>'opening');
     if exists(select from books.statement z where z.company=c and z.code=acct and (z.finished is null or
      (z.ends=(select max(ends) from books.statement where company=c and code=acct) and (z.closing<>running or z.ends+1<>start_day))))
      then raise exception 'Finalise previous statement and continue from its closing balance and date';end if;
     insert into books.statement(company,code,starts,ends,opening,closing,maker) values(c,acct,start_day,d,running,books.signed_amount(q->>'closing'),u) returning * into s;
     for x in select value from jsonb_array_elements(q->'rows') loop
      if nullif(x->>'valued','') is not null and not isfinite((x->>'valued')::date) then raise exception 'Check value date';end if;
      n:=n+1;deb:=books.signed_amount(x->>'debit');cr:=books.signed_amount(x->>'credit');amt:=cr-deb;running:=running+amt;
      if deb<0 or cr<0 or (deb=0)=(cr=0) or (x->>'dated')::date not between s.starts and s.ends
       or (x->>'dated')::date<start_day or length(x->>'details')>400 or length(x->>'ref')>120
       or (nullif(x->>'balance','') is not null and running<>books.signed_amount(x->>'balance')) then raise exception 'Check date order, amount and balance at line %',n;end if;
      start_day:=(x->>'dated')::date;
      insert into books.movement values(c,s.id,n,start_day,nullif(x->>'valued','')::date,x->>'ref',x->>'details',amt,null);
     end loop;
     if running<>s.closing then raise exception 'Statement does not balance';end if;
    else
     select * into strict s from books.statement where company=c and code=acct and id=(q->>'sheet')::uuid for update;
     if s.version is distinct from (q->>'version')::int then raise exception 'Statement changed. Refresh';end if;
     if not admin and exists(select from books.pairing p join books.voucher b on b.company=p.company and b.journal=p.entry
      where p.company=c and p.sheet=s.id and p.row_no=(q->>'row')::int and b.branch<>'MAIN') then raise exception 'Administrator required for branch';end if;
     if op='reopen' then
      if why is null or s.finished is null or exists(select from books.statement where company=c and code=acct and ends>s.ends and finished is not null) then raise exception 'Reopen newest first with a reason';end if;
      update books.statement set finished=null,reviewer=null,book=null where company=c and id=s.id;
     elsif s.finished is not null then raise exception 'Reconciliation finalised'; 
     elsif op='void' then
      if why is null or exists(select from books.statement where company=c and code=acct and ends>s.ends)
       or exists(select from books.pairing where company=c and sheet=s.id) then raise exception 'Unlink all matches and provide a reason';end if;
      delete from books.movement where company=c and sheet=s.id;
      delete from books.statement where company=c and id=s.id;
     elsif op='finalise' then
      if exists(select from books.statement where company=c and code=acct and ends<s.starts and finished is null) then raise exception 'Finalise earlier statements first';end if;
      info:=books.sheet_report(c,s,q,cfg.window_days);
      if s.maker=u or exists(select from books.pairing where company=c and sheet=s.id and actor=u)
       then raise exception 'Independent approver required';end if;
      if (info->>'difference')::numeric<>0 or (info->>'unmatched')::int<>0 or exists(select from books.progress where company=c and sheet=s.id and status<>'Matched')
       then raise exception 'Resolve all differences and outstanding entries';end if;
      update books.statement set finished=clock_timestamp(),reviewer=u,book=s.closing where company=c and id=s.id;
      res:=jsonb_build_object('book',s.closing::text);
     else
      select * into strict m from books.movement where company=c and sheet=s.id and row_no=(q->>'row')::int;
      if op='match' then
       if not coalesce(jsonb_array_length(q->'lines') between 1 and 60,false) then raise exception 'Select book lines';end if;
       for x in select value from jsonb_array_elements(q->'lines') loop
        select amount into amt from books.flow where company=c and code=acct and entry=(x->>'entry')::uuid and position=(x->>'position')::int
         and sheet is null and dated<=s.ends and journal_kind<>'Opening' and (admin or branch='MAIN');
        if not found or amt*m.amount<=0 then raise exception 'Ineligible ledger entry';end if;
        insert into books.pairing values(c,s.id,m.row_no,(x->>'entry')::uuid,(x->>'position')::int,u);
       end loop;
       if exists(select from books.progress where company=c and sheet=s.id and row_no=m.row_no and
         (abs(linked)>abs(amount) or (jsonb_array_length(links)>1 and not admin))) then raise exception 'Check amount or request administrator split matching';end if;
      elsif op in ('unlink','review','clear') and why is not null then
       if op='unlink' then
        if exists(select from books.pairing p join books.journal j on j.company=p.company and j.id=p.entry join books.period y on y.company=j.company and y.starts=j.fy where p.company=c and p.sheet=s.id and y.locked) then raise exception 'Year locked';end if;
        if not admin and exists(select from books.pairing where company=c and sheet=s.id and row_no=m.row_no and actor<>u) then raise exception 'Administrator required';end if;
        delete from books.pairing where company=c and sheet=s.id and row_no=m.row_no;
       end if;
      else raise exception 'Unknown action or missing reason';end if;
      update books.movement set review=case when op='review' then why end where company=c and sheet=s.id and row_no=m.row_no;
     end if;
     update books.statement set version=version+1 where company=c and id=s.id;
    end if;
    if not exists(select from books.period where company=c and starts<=s.starts and ends>=s.ends and not locked)
      or exists(select from books.pairing p join books.journal j on j.company=p.company and j.id=p.entry join books.period y on y.company=j.company and y.starts=j.fy
        where p.company=c and p.sheet=s.id and y.locked) then raise exception 'Use an unlocked financial year';end if;
    res:=res||jsonb_build_object('sheet',s.id);
   end if;
 end if;
 insert into books.treasury_log(company,token,actor,request,result) values(c,nonce,u,q,res);
 return res;
end $$;

create function public.finance_treasury(company uuid,command jsonb) returns jsonb language sql security invoker set search_path='' as $$
 select books.treasury(company,command)
$$;
revoke execute on all functions in schema books from public,anon,authenticated;
grant execute on function books.run(uuid,jsonb),books.transactions(uuid,jsonb),books.treasury(uuid,jsonb) to authenticated;
revoke all on function public.finance_treasury(uuid,jsonb) from public,anon;
grant execute on function public.finance_treasury(uuid,jsonb) to authenticated;

-- Keep Synchrony's role, deduplication, expiry and deep-link conventions.
create function books.capital_alerts(c uuid,u uuid,r text) returns void language plpgsql set search_path='' as $$
declare cfg books.config;admin boolean:=books.admin(c,u);
begin
 if not books.allowed(c,u) then return;end if;
 select * into cfg from books.config where company=c;
 if not found then return;end if;
 with open_items as materialized (
 select * from books.positions(c,current_date) where (branch='MAIN' or admin)
 ), issues as (
 select 'advance/'||id key,'Unallocated funds · '||name title,number||' · Allocate or investigate INR '||advance msg,
 jsonb_build_object('voucher',id) link,id::text ref from open_items where advance>0 and days>=cfg.stale_days
 union all select 'large/'||id,'Large receivable · '||name,number||' · Confirm collection of INR '||balance,
 jsonb_build_object('voucher',id),id::text from open_items where side='Customer' and balance>=cfg.large_due and due>current_date+7
 union all select 'limit/'||p.id,'Credit exposure · '||p.name,'Review terms before extending further credit · INR '||sum(balance),
 jsonb_build_object('treasury','Receivables','party',p.id),p.id::text from public.customers p join open_items i on i.party=p.id and i.side='Customer'
 where p.company_id=c and (p.account_details->>'creditLimit') ~ '^[0-9]+(\.[0-9]+)?$'
 group by p.id,p.name,p.account_details->>'creditLimit' having sum(balance)>0 and sum(balance)>=0.9*(p.account_details->>'creditLimit')::numeric
 union all select 'cash/'||w.code,'Cash limit · '||w.name,'Review excess cash and arrange a deposit · INR '||sum(f.amount),
 jsonb_build_object('treasury','Cash','code',w.code),w.code from books.liquid w join books.flow f using(company,code)
 where w.company=c and not w.bank and (not w.restricted or admin) and f.dated<=current_date group by w.code,w.name,w.ceiling having sum(f.amount)>w.ceiling
 union all select 'bank/'||w.code,'Reconciliation overdue · '||w.name,'Review '||count(*)||' ageing entries against the bank statement',
 jsonb_build_object('treasury','Banking','code',w.code),w.code from books.liquid w join books.flow f using(company,code)
 where w.company=c and w.bank and (not w.restricted or admin) and f.journal_kind<>'Opening' and f.finished is null and f.dated<=current_date-cfg.stale_days group by w.code,w.name
 union all select 'difference/'||s.id,'Statement difference · '||w.name,'Investigate INR '||(s.closing-coalesce(sum(f.amount),0))||' before approval',
 jsonb_build_object('treasury','Reconcile','code',w.code,'sheet',s.id),s.id::text from books.statement s join books.liquid w using(company,code)
 left join books.flow f on f.company=c and f.code=s.code and f.dated<=s.ends
 where s.company=c and s.finished is null and (not w.restricted or admin) group by s.id,w.name,w.code,s.closing having s.closing<>coalesce(sum(f.amount),0)
 ), active as (
 select 'books/capital/'||key k,* from issues
 ), refreshed as (
 insert into public.system_notifications as dest(company_id,recipient_id,notification_type,severity,title,message,linked_module,linked_record_id,action_key,action_info)
 select c,u,'Finance','High',title,msg,'Finance',ref,k,link||jsonb_build_object('role',r,'department','Finance','state','Open','strength','Required') from active
 on conflict(company_id,recipient_id,action_key) where action_key is not null do update set
 title=excluded.title,message=excluded.message,action_info=excluded.action_info,changed_at=now(),edition=gen_random_uuid(),resolved_at=null,read_at=null
 where (dest.title,dest.message,dest.action_info) is distinct from (excluded.title,excluded.message,excluded.action_info) or dest.resolved_at is not null)
 update public.system_notifications n set resolved_at=now(),changed_at=now(),edition=gen_random_uuid()
 where n.company_id=c and n.recipient_id=u and n.action_key like 'books/capital/%' and n.resolved_at is null and not exists(select from active where k=n.action_key);
end $$;
revoke all on function books.capital_alerts(uuid,uuid,text) from public,anon,authenticated;
do $$
declare src text:=pg_get_functiondef('books.remind(uuid,uuid,text)'::regprocedure);
begin
 if position('with pending as (' in src)=0 or position('n.action_key like ''books/%''' in src)=0 then raise exception 'Review inbox compatibility';end if;
 execute replace(replace(src,'with pending as (','perform books.capital_alerts(c,u,r); with pending as ('),
 'n.action_key like ''books/%''','n.action_key like ''books/%'' and n.action_key not like ''books/capital/%''');
end $$;
