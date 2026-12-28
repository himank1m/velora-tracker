-- The linked installation still has the legacy four-role constraint.
-- Preserve prior roles and require an authorised profile update for the new ones.
do $$
begin
 if exists(select from pg_constraint where conrelid='public.profiles'::regclass and conname='profiles_role_check'
    and pg_get_constraintdef(oid) = $legacy$CHECK ((role = ANY (ARRAY['CEO'::text, 'Manager'::text, 'Sales Executive'::text, 'Logistics Officer'::text])))$legacy$) then
   alter table public.profiles drop constraint profiles_role_check;
   alter table public.profiles add constraint profiles_role_check check (
     role in ('CEO','Manager','Sales Executive','Logistics Officer','Company Manager','Finance Manager'));
 end if;
end $$;
create policy books_no_self_promotion on public.profiles as restrictive for insert to authenticated
 with check (role not in ('Company Manager','Finance Manager'));

-- Company-scoped INR journal. The browser has no table privileges.
create schema books;
revoke all on schema books from public,anon,authenticated;
create table books.config(
 company uuid primary key references public.companies(id),
 approval boolean not null default false
);
create table books.operator(
 company uuid references books.config, person uuid references public.profiles(id) on delete cascade,
 primary key(company,person)
);
create table books.period(
 company uuid references books.config, starts date, ends date not null, locked boolean not null default false,
 counter bigint not null default 0, primary key(company,starts),
 check(ends>=starts and ends<=(starts+interval '1 year')::date-1)
);
create table books.account(
 company uuid references books.config, code text check(code ~ '^[A-Z0-9][A-Z0-9._-]{0,23}$'),
 name text not null check(length(trim(name)) between 1 and 100),
 description text not null default '' check(length(description)<=400),
 class text not null check(class in ('Asset','Liability','Equity','Revenue','Direct expense','Indirect expense')),
 parent text, grouping boolean not null,
 primary key(company,code), foreign key(company,parent) references books.account,
 check(parent is null or parent<>code)
);
create index account_parent on books.account(company,parent);
create table books.journal(
 company uuid, id uuid default gen_random_uuid(), fy date not null, number bigint not null,
 kind text not null check(kind in ('Journal','Opening','Reversal')),
 dated date not null, reference text not null check(length(trim(reference)) between 1 and 80),
 memo text not null check(length(trim(memo)) between 1 and 500),
 source uuid, snapshot jsonb, original uuid,
 state text not null default 'Draft' check(state in ('Draft','Approved','Posted','Cancelled')),
 maker uuid not null, approver uuid, poster uuid, posted_at timestamptz,
 needs_approval boolean not null, created_at timestamptz not null default clock_timestamp(),
 primary key(company,id), unique(company,fy,number),
 foreign key(company,fy) references books.period,
 foreign key(company,original) references books.journal,
 check((kind='Reversal')=(original is not null)),
 check(approver is null or approver<>maker),
 check((state='Posted')=(poster is not null and posted_at is not null))
);
create unique index journal_reference on books.journal(company,fy,lower(reference)) where state<>'Cancelled';
create unique index single_reversal on books.journal(company,original) where original is not null and state<>'Cancelled';
create unique index journal_source on books.journal(company,source) where source is not null and state<>'Cancelled';
create index journal_dates on books.journal(company,dated,number);
create table books.line(
 company uuid, entry uuid, position smallint, code text not null,
 debit numeric(20,2) not null, credit numeric(20,2) not null,
 primary key(company,entry,position), foreign key(company,entry) references books.journal,
 foreign key(company,code) references books.account,
 check((debit>0 and credit=0) or (credit>0 and debit=0))
);
create index ledger_account on books.line(company,code,entry);
create table books.event(
 company uuid references books.config, token uuid, actor uuid not null,
 recorded timestamptz not null default clock_timestamp(), request jsonb not null, result jsonb not null,
 primary key(company,token)
);
create index book_history on books.event(company,recorded desc);
create index journal_history on books.event(company,(result->>'id'));

do $$
declare t text;
begin
 foreach t in array array['config','operator','period','account','journal','line','event'] loop
   execute format('alter table books.%I enable row level security',t);
   execute format('revoke all on books.%I from public,anon,authenticated',t);
 end loop;
end $$;

-- A draft is a complete immutable proposal. Corrections start with cancellation or a counter-entry.
create function books.guard() returns trigger language plpgsql set search_path='' as $$
declare dr numeric; cr numeric; total int;
begin
 if tg_op='DELETE' then raise exception 'Accounting history is permanent'; end if;
 if tg_table_name='line' then
   if tg_op<>'INSERT' or not exists(select from books.journal where company=new.company and id=new.entry and state='Draft') then
     raise exception 'Lines are immutable'; end if;
   if not exists(select from books.account where company=new.company and code=new.code and not grouping)
     then raise exception 'Select a posting account'; end if;
   return new;
 end if;
 if tg_table_name='event' then raise exception 'Audit history is permanent'; end if;
 if not exists(select from books.period where company=new.company and starts=new.fy and new.dated between starts and ends and not locked)
    then raise exception 'Financial year locked or missing'; end if;
 if tg_op='INSERT' then
   if new.state<>'Draft' then raise exception 'Save a draft first'; end if;
   return new;
 end if;
 if old.state in ('Posted','Cancelled') or
    (to_jsonb(old)-array['state','approver','poster','posted_at']) is distinct from
    (to_jsonb(new)-array['state','approver','poster','posted_at']) then raise exception 'Journal is immutable'; end if;
 if new.state='Posted' then
   if (new.needs_approval or (select approval from books.config where company=new.company)) and
     (old.state<>'Approved' or old.approver is null) then raise exception 'Independent approval required'; end if;
   select count(*),sum(debit),sum(credit) into total,dr,cr from books.line where company=new.company and entry=new.id;
   if total<2 or dr<>cr or dr<=0 then raise exception 'Journal must balance'; end if;
 elsif new.state='Approved' then
   if old.state<>'Draft' or new.approver is null then raise exception 'Invalid approval'; end if;
 elsif new.state<>'Cancelled' then raise exception 'Invalid transition'; end if;
 return new;
end $$;
create trigger protect_journal before insert or update or delete on books.journal for each row execute function books.guard();
create trigger protect_line before insert or update or delete on books.line for each row execute function books.guard();
create trigger protect_history before update or delete on books.event for each row execute function books.guard();

create function books.seed(c uuid) returns void language sql set search_path='' as $$
 insert into books.account(company,code,name,class,parent,grouping) values
 (c,'1000','Assets','Asset',null,true),
 (c,'1100','Current assets','Asset','1000',true),
 (c,'1110','Cash accounts','Asset','1100',true),
 (c,'1111','Cash in hand','Asset','1110',false),
 (c,'1120','Bank accounts','Asset','1100',true),
 (c,'1130','Sundry debtors','Asset','1100',true),
 (c,'1140','Stock in trade','Asset','1100',false),
 (c,'1150','Input tax','Asset','1100',true),
 (c,'1200','Fixed assets','Asset','1000',true),
 (c,'2000','Liabilities','Liability',null,true),
 (c,'2100','Current liabilities','Liability','2000',true),
 (c,'2110','Sundry creditors','Liability','2100',true),
 (c,'2120','Tax payable','Liability','2100',true),
 (c,'3000','Capital and equity','Equity',null,true),
 (c,'3100','Capital','Equity','3000',false),
 (c,'3200','Retained earnings','Equity','3000',false),
 (c,'4000','Revenue','Revenue',null,true),
 (c,'4100','Sales','Revenue','4000',false),
 (c,'5000','Direct expenses','Direct expense',null,true),
 (c,'5100','Cost of sales','Direct expense','5000',false),
 (c,'6000','Indirect expenses','Indirect expense',null,true),
 (c,'6100','Office expenses','Indirect expense','6000',false)
$$;

create function books.write_entry(c uuid, q jsonb, u uuid, admin boolean) returns jsonb
language plpgsql set search_path='' as $$
declare
 op text:=q->>'op'; nonce uuid:=(q->>'token')::uuid; old_event books.event; j books.journal;
 cfg books.config; yr books.period; first_day date; last_day date; d date; fy_start date;
 row_id uuid; src uuid; src_data jsonb; ref text:=trim(q->>'reference'); note text:=trim(q->>'memo');
 k text; parent_row books.account; detail jsonb; idx int:=0; amount_dr numeric:=0; amount_cr numeric:=0;
 n bigint; person_id uuid; response jsonb;
begin
 if nonce is null then raise exception 'Request ID required'; end if;
 if op in ('year','lock','reopen','approval','access','approve','account') and not admin then
   raise exception 'Company accounting administrator required'; end if;
 if op='year' then
   insert into books.config(company) values(c) on conflict do nothing;
   if found then perform books.seed(c); end if;
 end if;
 -- Serialise period changes, references and numbering in this company only.
 select * into cfg from books.config where company=c for update;
 if not found then raise exception 'Set up a financial year first'; end if;
 if not admin and not exists(select from books.operator where company=c and person=u) then raise exception 'Books access denied'; end if;
 select * into old_event from books.event where company=c and token=nonce;
 if found then
   if old_event.actor<>u or old_event.request<>q then raise exception 'Request ID reused'; end if;
   return old_event.result;
 end if;
 select min(starts),max(ends) into first_day,last_day from books.period where company=c;
 case op
 when 'year' then
   d:=(q->>'starts')::date;
   if d is null or d not between date '1900-01-01' and date '2199-12-31' or (last_day is not null and d<>last_day+1)
     then raise exception 'Choose the day after the last financial year'; end if;
   insert into books.period(company,starts,ends) values(c,d,(d+interval '1 year')::date-1);
 when 'approval' then
   if jsonb_typeof(q->'enabled') is distinct from 'boolean' then raise exception 'Choose approval policy'; end if;
   update books.config set approval=(q->>'enabled')::boolean where company=c;
 when 'access' then
   person_id:=(q->>'person')::uuid;
   if person_id is null or jsonb_typeof(q->'enabled') is distinct from 'boolean' then raise exception 'Select an operator'; end if;
   if (q->>'enabled')::boolean then
     if not exists(select from public.company_memberships m join public.profiles p on p.id=m.user_id
       where m.company_id=c and m.user_id=person_id and m.status='Active' and p.role in ('Finance Manager','Company Manager','CEO'))
       then raise exception 'Eligible active company member required'; end if;
     insert into books.operator values(c,person_id) on conflict do nothing;
   else delete from books.operator where company=c and person=person_id; end if;
 when 'lock','reopen' then
   fy_start:=(q->>'fy')::date;
   if nullif(trim(q->>'reason'),'') is null then raise exception 'Reason required'; end if;
   if op='lock' and exists(select from books.journal where company=c and fy=fy_start and state in ('Draft','Approved'))
     then raise exception 'Post or cancel outstanding drafts first'; end if;
   if exists(select from books.period where company=c and
      ((starts<fy_start and not locked) or (starts>fy_start and locked))) then raise exception 'Lock oldest first and reopen newest first'; end if;
   update books.period set locked=(op='lock') where company=c and starts=fy_start and locked=(op='reopen');
   if not found then raise exception 'Year missing or state changed'; end if;
 when 'account' then
   select * into parent_row from books.account where company=c and code=q->>'parent' and grouping;
   if not found then raise exception 'Select a valid account group'; end if;
   if (with recursive chain as (
     select code,parent from books.account where company=c and code=parent_row.code
     union all select a.code,a.parent from books.account a join chain b on a.code=b.parent where company=c
   ) select count(*) from chain)>=12 then raise exception 'Account group depth limit reached'; end if;
   insert into books.account(company,code,name,description,class,parent,grouping)
   values(c,upper(trim(q->>'code')),trim(q->>'name'),coalesce(trim(q->>'description'),''),parent_row.class,parent_row.code,(q->>'grouping')::boolean);
 when 'draft','reverse' then
   d:=(q->>'dated')::date;
   select * into yr from books.period where company=c and d between starts and ends and not locked;
   if not found then raise exception 'Financial year locked or missing'; end if;
   if op='reverse' then
     select * into j from books.journal where company=c and id=(q->>'id')::uuid and state='Posted' and kind<>'Reversal';
     if not found or d<j.dated then raise exception 'Select a posted original and a valid reversal date'; end if;
     k:='Reversal';
   else
     k:=q->>'kind';
     if k is null or k not in ('Opening','Journal') then raise exception 'Invalid journal type'; end if;
     if k='Opening' and d<>first_day then raise exception 'Opening entries belong on the first day of the books'; end if;
     src:=nullif(q->>'source','')::uuid;
     if src is not null then
       select jsonb_build_object('number',record_number,'type',record_type,'date',transaction_date,'amount',amount::text,
         'sale',total_sale_amount::text,'paid',amount_paid::text,'currency',currency,'order',coalesce(order_ref,order_id::text),'status',payment_status) into src_data
       from public.finance_records where company_id=c and id=src;
       if not found then raise exception 'Source missing in this company'; end if;
     end if;
   end if;
   update books.period set counter=counter+1 where company=c and starts=yr.starts returning counter into n;
   insert into books.journal(company,fy,number,kind,dated,reference,memo,source,snapshot,original,maker,needs_approval)
   values(c,yr.starts,n,k,d,ref,note,src,src_data,j.id,u,cfg.approval) returning id into row_id;
   if op='reverse' then
     insert into books.line select c,row_id,position,code,credit,debit from books.line where company=c and entry=j.id;
   else
     if jsonb_typeof(q->'lines') is distinct from 'array' or jsonb_array_length(q->'lines') not between 2 and 100
       then raise exception 'Use 2 to 100 lines'; end if;
     for detail in select value from jsonb_array_elements(q->'lines') loop
       if coalesce(detail->>'debit','') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
          or coalesce(detail->>'credit','') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
          then raise exception 'Use positive INR amounts with up to two decimals'; end if;
       if k='Opening' and exists(select from books.account where company=c and code=detail->>'code' and class not in ('Asset','Liability','Equity'))
         then raise exception 'Opening entries require balance sheet accounts'; end if;
       idx:=idx+1;
       insert into books.line values(c,row_id,idx,detail->>'code',(detail->>'debit')::numeric,(detail->>'credit')::numeric);
       amount_dr:=amount_dr+(detail->>'debit')::numeric;
       amount_cr:=amount_cr+(detail->>'credit')::numeric;
     end loop;
     if amount_dr<>amount_cr or amount_dr<=0 then raise exception 'Journal must balance'; end if;
     if exists(select from books.line where company=c and entry=row_id group by code having min(debit)=0 and min(credit)=0)
       then raise exception 'Use different accounts on each side'; end if;
   end if;
 when 'cancel','approve','post' then
   select * into j from books.journal where company=c and id=(q->>'id')::uuid and state in ('Draft','Approved');
   if not found then raise exception 'Draft missing or already processed'; end if;
   row_id:=j.id;
   if op='approve' then
     if u=j.maker then raise exception 'An independent approver is required'; end if;
     update books.journal set state='Approved',approver=u where company=c and id=row_id;
   elsif op='cancel' then
     if nullif(trim(q->>'reason'),'') is null then raise exception 'Reason required'; end if;
     if not admin and j.maker<>u then raise exception 'Only creator or administrator can cancel'; end if;
     update books.journal set state='Cancelled' where company=c and id=row_id;
   else
     update books.journal set state='Posted',poster=u,posted_at=clock_timestamp() where company=c and id=row_id;
   end if;
 else raise exception 'Unknown accounting command';
 end case;
 response:=jsonb_build_object('id',row_id,'op',op,'number',n);
 insert into books.event(company,token,actor,request,result) values(c,nonce,u,q,response);
 return response;
end $$;

create function books.run(c uuid,q jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); admin boolean; op text:=q->>'op'; d1 date; d2 date; acct text:=q->>'code';
 output jsonb; skip integer:=coalesce((q->>'offset')::int,0); journal_id uuid; rows_json jsonb;
begin
 select p.role in ('CEO','Company Manager') and m.membership_role in ('Owner','Admin','Manager') into admin
 from public.company_memberships m join public.profiles p on p.id=m.user_id
 where m.user_id=u and m.company_id=c and m.status='Active' and p.role in ('CEO','Company Manager','Finance Manager');
 if admin is null or (not admin and not exists(select from books.operator where company=c and person=u)) then
    raise exception 'Books access denied. Ask a company administrator for accounting access'; end if;
 if q ?| array['branch','branch_id','company','company_id'] then raise exception 'Use the active company scope only'; end if;
 if op is null or length(q::text)>65536 or skip<0 then raise exception 'Invalid accounting request'; end if;
 if op='home' then
   return jsonb_build_object('admin',admin,'user',u,'approval',coalesce((select approval from books.config where company=c),false),
     'years',coalesce((select jsonb_agg(to_jsonb(y)-'company' order by starts desc) from books.period y where company=c),'[]'),
     'accounts',coalesce((select jsonb_agg(to_jsonb(a)-'company' order by code) from books.account a where company=c),'[]'),
     'people',case when admin then coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name,'role',p.role,
       'enabled',exists(select from books.operator where company=c and person=p.id))) from public.company_memberships m
       join public.profiles p on p.id=m.user_id where m.company_id=c and m.status='Active' and p.role in ('CEO','Company Manager','Finance Manager')
       and not (p.role in ('CEO','Company Manager') and m.membership_role in ('Owner','Admin','Manager'))),'[]') else '[]'::jsonb end);
 elsif op='audit' then
   select jsonb_agg(x) into rows_json from (
     select actor,recorded,token,request-'lines'-'token' as decision,result->>'id' as entry
     from books.event where company=c order by recorded desc,token limit 51 offset skip
   ) x;
 elsif op='detail' then
   journal_id:=(q->>'id')::uuid;
   select (to_jsonb(j)-'company')||jsonb_build_object(
     'lines',(select jsonb_agg(jsonb_build_object('code',code,'debit',debit::text,'credit',credit::text) order by position)
       from books.line where company=c and entry=j.id),
     'history',(select jsonb_agg(jsonb_build_object('actor',actor,'at',recorded,'action',request->>'op','reason',request->>'reason') order by recorded)
       from books.event where company=c and result->>'id'=j.id::text),
     'reversal',(select id from books.journal where company=c and original=j.id and state<>'Cancelled'))
     into output from books.journal j where j.company=c and j.id=journal_id;
   if not found then raise exception 'Journal not found'; end if;
   return output;
 elsif op in ('trial','register','ledger') then
   d1:=(q->>'from')::date; d2:=(q->>'to')::date;
   if d2<d1 or not exists(select from books.period where company=c and d1 between starts and ends and d2 between starts and ends)
     then raise exception 'Choose a range inside one financial year'; end if;
   if op='trial' then
     with activity as (
       select l.code,coalesce(sum(debit-credit) filter(where j.dated<d1 or j.kind='Opening'),0) as opening,
         coalesce(sum(debit) filter(where j.dated>=d1 and j.kind<>'Opening'),0) as dr,
         coalesce(sum(credit) filter(where j.dated>=d1 and j.kind<>'Opening'),0) as cr
       from books.journal j join books.line l on l.company=j.company and l.entry=j.id
       where j.company=c and j.state='Posted' and j.dated<=d2 group by l.code
     )
     select jsonb_agg(jsonb_build_object('code',code,'opening',opening::text,'debit',dr::text,'credit',cr::text,'closing',(opening+dr-cr)::text) order by code)
       into rows_json from activity;
   elsif op='register' then
     select jsonb_agg(x) into rows_json from (
       select j.id,j.fy,j.number,j.dated,j.reference,j.memo,j.state,j.kind,
         (select sum(debit)::text from books.line where company=c and entry=j.id) as total
       from books.journal j where j.company=c and j.dated between d1 and d2
       and (nullif(q->>'state','') is null or j.state=q->>'state')
       order by j.dated desc,j.number desc limit 51 offset skip
     ) x;
   else
     if not exists(select from books.account where company=c and code=acct and not grouping) then raise exception 'Select a ledger account'; end if;
     with ledger as (
       select j.id,j.fy,j.number,j.dated,j.reference,j.memo,j.kind,l.position,l.debit,l.credit,
         j.dated<d1 or j.kind='Opening' as prior
       from books.journal j join books.line l on j.company=l.company and j.id=l.entry
       where j.company=c and j.state='Posted' and j.dated<=d2 and l.code=acct
     ), summary as (
       select coalesce(sum(debit-credit) filter(where prior),0) as opening,
         coalesce(sum(debit-credit),0) as closing from ledger
     )
     select jsonb_build_object('opening',opening::text,'closing',closing::text,'rows',coalesce((
       select jsonb_agg(x) from (
         select id,fy,number,dated,reference,memo,kind,debit::text,credit::text,
           (opening+sum(debit-credit) over(order by dated,number,position))::text as balance
         from ledger where not prior order by dated,number,position limit 51 offset skip
       ) x),'[]')) into output from summary;
     return output;
   end if;
 else return books.write_entry(c,q,u,admin);
 end if;
 return jsonb_build_object('rows',coalesce(rows_json,'[]'));
end $$;
revoke all on all functions in schema books from public,anon,authenticated;
grant usage on schema books to authenticated;
grant execute on function books.run(uuid,jsonb) to authenticated;
create function public.finance_books(company uuid,command jsonb) returns jsonb language sql security invoker set search_path='' as $$
 select books.run(company,command)
$$;
revoke all on function public.finance_books(uuid,jsonb) from public,anon;
grant execute on function public.finance_books(uuid,jsonb) to authenticated;
