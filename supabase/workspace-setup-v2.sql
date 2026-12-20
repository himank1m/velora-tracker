-- Depends on first_sign_in_setup. Does not change existing profiles or companies.
begin;

create or replace function public.finish_workspace_setup_v2(
  p_full_name text, p_company_id uuid, p_company_name text, p_country text,
  p_industry text, p_setup jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  pending boolean;
  result jsonb;
  details jsonb;
  company_id uuid;
  year_start text := nullif(p_setup->>'financialYearStart', '');
  books_start text := nullif(p_setup->>'booksStart', '');
  currency text := nullif(p_setup->>'currency', '');
  registration text := coalesce(p_setup->>'registration', 'unspecified');
begin
  if caller is null then
    raise exception 'Sign in to set up a workspace.' using errcode = '42501';
  end if;
  select onboarding_pending into pending from public.profiles where id = caller for update;
  if pending is true and p_company_id is null then
    if jsonb_typeof(p_setup) is distinct from 'object' or pg_column_size(p_setup) > 4096 then
      raise exception 'Invalid company setup details.' using errcode = '22023';
    end if;
    if currency is not null and currency not in ('INR','USD','GBP','BRL','AED','RUB','CAD','EUR') then
      raise exception 'Select an available reference currency.' using errcode = '22023';
    end if;
    if registration not in ('unspecified','registered','not_registered') then
      raise exception 'Select a valid tax registration status.' using errcode = '22023';
    end if;
    if (year_start is null) <> (books_start is null) or
      (year_start is not null and (year_start !~ '^\d{4}-\d{2}-\d{2}$' or books_start !~ '^\d{4}-\d{2}-\d{2}$' or
        books_start::date < year_start::date or books_start::date >= year_start::date + interval '1 year')) then
      raise exception 'Books must start within the first financial year, or leave both dates blank.' using errcode = '22023';
    end if;
    details := jsonb_strip_nulls(jsonb_build_object(
      'printName', nullif(left(btrim(p_setup->>'printName'), 100), ''),
      'region', nullif(left(btrim(p_setup->>'region'), 80), ''),
      'address', nullif(left(btrim(p_setup->>'address'), 220), ''),
      'currency', currency, 'financialYearStart', year_start, 'booksStart', books_start,
      'registration', registration
    ));
  end if;

  result := public.finish_workspace_setup(p_full_name, p_company_id, p_company_name, p_country, p_industry);
  company_id := (result->'company'->>'id')::uuid;
  if details is not null then
    update public.companies
    set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{setup}', details)
    where id = company_id and created_by = caller;
  end if;
  return result || jsonb_build_object('setup', (select c.settings->'setup' from public.companies c where c.id = company_id));
end;
$$;

revoke all on function public.finish_workspace_setup_v2(text, uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.finish_workspace_setup_v2(text, uuid, text, text, text, jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
