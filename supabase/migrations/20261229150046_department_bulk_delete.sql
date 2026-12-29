-- Shared files may be attached to several departments. Keep the file and
-- metadata together, with a reversible vault trash instead of storage deletes.
alter table public.documents add column trashed_at timestamptz;

-- NULL snapshot previews a single register. Confirming requires the same
-- company, register and row versions. All existing RLS and triggers apply.
create function public.department_bulk_delete(p_company uuid, p_register text, p_snapshot text default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  actor_role text;
  required_role text;
  total bigint;
  stamp text;
  removed bigint;
  removed_stamp text;
  dependency text;
  linked boolean;
  -- Physical tuple versions include edits even in tables without updated_at.
  -- This is a change detector, not an authorization token.
  fingerprint constant text := $query$
    select count(*), md5($1::text || ':' || $2 || ':' ||
      coalesce(string_agg(slot::text || ':' || revision, ',' order by slot), ''))
    from versions
  $query$;
begin
  case
    when p_register in ('vehicles','procurement_requests','suppliers') then required_role := 'Inventory Manager';
    when p_register in ('quotes','finance_records') then required_role := 'Finance Manager';
    when p_register in ('shipments','logistics_partners') then required_role := 'Logistics Manager';
    when p_register in ('orders','customers','documents','employees','hr_departments','payroll_records',
                        'attendance_records','leave_requests','performance_notes') then required_role := 'Company Manager';
    else raise exception 'Unsupported register';
  end case;

  select p.role into actor_role
  from public.profiles p join public.company_memberships m on m.user_id = p.id
  where m.company_id = p_company and m.status = 'Active' and p.id = auth.uid();
  if actor_role is null or actor_role not in ('CEO','Company Manager',required_role) then
    raise exception 'Access denied' using errcode = '42501';
  end if;

  execute format('with versions as (
    select ctid as slot, xmin::text as revision from public.%I where company_id = $1 %s %s
  ) ', p_register, case when p_register='documents' then 'and trashed_at is null' else '' end,
       case when p_snapshot is null then '' else 'order by ctid for update' end) || fingerprint
  into total, stamp using p_company, p_register;

  if p_snapshot is not null and (total = 0 or stamp <> p_snapshot) then
    raise exception 'Records changed. Reopen Delete all to review the latest count.';
  end if;

  -- Lock the employee rows above before checking for children on confirmation.
  -- In particular, payroll and HR foreign keys can cascade on employee removal.
  if p_register = 'employees' and total > 0 then
    foreach dependency in array array['payroll_records','attendance_records','leave_requests','performance_notes',
                                      'salary_history','employee_bonuses','employee_deductions','payslips'] loop
      if to_regclass('public.' || dependency) is not null then
        execute format('select exists (
          select from public.%I child join public.employees e on child.employee_id = e.id
          where e.company_id = $1
        )', dependency) into linked using p_company;
        if linked then
          raise exception 'Employees have linked HR or payroll records. Resolve those links first.';
        end if;
      end if;
    end loop;
  end if;

  if p_snapshot is null then
    return jsonb_build_object('count',total,'snapshot',stamp);
  end if;

  -- Verify the exact rows returned by DELETE too. A concurrent insert, a
  -- skipped row or a failing trigger must never leave a partial sweep.
  if p_register = 'documents' then
    execute 'with versions as (
      update public.documents d set trashed_at = now()
      from public.documents original
      where d.ctid = original.ctid and d.company_id = $1 and d.trashed_at is null
      returning original.ctid as slot, original.xmin::text as revision
    ) ' || fingerprint into removed, removed_stamp using p_company, p_register;
  else
    execute format('with versions as (
      delete from public.%I where company_id = $1 returning ctid as slot, xmin::text as revision
    ) ', p_register) || fingerprint into removed, removed_stamp using p_company, p_register;
  end if;
  if removed <> total or removed_stamp <> stamp then
    raise exception 'Records changed or protected. Reopen Delete all and try again.';
  end if;
  return jsonb_build_object('deleted',removed);
end;
$$;

revoke execute on function public.department_bulk_delete(uuid,text,text) from public, anon;
grant execute on function public.department_bulk_delete(uuid,text,text) to authenticated;

-- ATLAS uses a reversible journal. Keep the same revision checks, manager
-- gate, movement locks and audit rules as a single deletion, in one transaction.
create function public.atlas_delete_batch(p_company uuid, p_since bigint, p_kind text, p_ids text[])
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  code text;
  revision bigint := p_since;
begin
  if p_kind is null or p_kind not in ('deleteAsset','deletePlace') or
     p_since is null or coalesce(cardinality(p_ids),0) = 0 then
    raise exception 'Invalid ATLAS selection';
  end if;
  foreach code in array p_ids loop
    perform atlas.run(p_company, revision, jsonb_build_object('kind',p_kind,'id',code,'confirmed',true));
    revision := revision + 1;
  end loop;
  return atlas.run(p_company,p_since,null);
end;
$$;

revoke execute on function public.atlas_delete_batch(uuid,bigint,text,text[]) from public, anon;
grant execute on function public.atlas_delete_batch(uuid,bigint,text,text[]) to authenticated;
