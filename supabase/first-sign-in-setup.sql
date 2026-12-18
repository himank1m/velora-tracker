-- Apply after phase8-business-ecosystem.sql. Existing profiles bypass setup.
begin;

alter table public.profiles add column if not exists onboarding_pending boolean;
alter table public.profiles alter column onboarding_pending set default true;
alter table public.profiles add column if not exists onboarding_company_id uuid
  references public.companies(id) on delete set null;

create or replace function public.finish_workspace_setup(
  p_full_name text,
  p_company_id uuid default null,
  p_company_name text default null,
  p_country text default null,
  p_industry text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  account public.profiles%rowtype;
  workspace_id uuid := p_company_id;
  full_name_input text := btrim(coalesce(p_full_name, ''));
  company_name_input text := btrim(coalesce(p_company_name, ''));
  country_input text := btrim(coalesce(p_country, ''));
  industry_input text := btrim(coalesce(p_industry, ''));
  slug_prefix text;
begin
  if caller is null then
    raise exception 'Sign in to set up a workspace.' using errcode = '42501';
  end if;

  select * into account from public.profiles where id = caller for update;
  if not found then
    raise exception 'Your access profile is not ready.' using errcode = '42501';
  end if;
  if account.onboarding_pending is distinct from true then
    if account.onboarding_company_id is not null and public.is_company_member(account.onboarding_company_id) then
      return (select jsonb_build_object('company', to_jsonb(c) - 'settings', 'full_name', account.full_name)
              from public.companies c where c.id = account.onboarding_company_id);
    end if;
    raise exception 'This account is not awaiting setup.' using errcode = '42501';
  end if;
  if char_length(full_name_input) not between 2 and 80 then
    raise exception 'Enter a full name between 2 and 80 characters.' using errcode = '22023';
  end if;

  if workspace_id is not null then
    if not public.is_company_member(workspace_id) then
      raise exception 'You are not a member of this workspace.' using errcode = '42501';
    end if;
  else
    if exists (select 1 from public.company_memberships where user_id = caller and status = 'Active') then
      raise exception 'Choose one of your existing workspaces.' using errcode = '22023';
    end if;
    if char_length(company_name_input) not between 2 and 100
      or char_length(country_input) not between 2 and 80
      or char_length(industry_input) > 80 then
      raise exception 'Enter a company name and country within the field limits.' using errcode = '22023';
    end if;
    workspace_id := gen_random_uuid();
    slug_prefix := trim(both '-' from regexp_replace(lower(left(company_name_input, 48)), '[^a-z0-9]+', '-', 'g'));
    insert into public.companies (id, name, slug, country, industry, created_by)
    values (workspace_id, company_name_input, coalesce(nullif(slug_prefix, ''), 'workspace') || '-' || workspace_id,
      country_input, nullif(industry_input, ''), caller);
    -- The Phase 8 creator trigger grants ownership of this new company only.
    if not public.is_company_member(workspace_id) then
      raise exception 'Workspace membership could not be created.';
    end if;
  end if;

  update public.profiles
  set full_name = full_name_input, onboarding_pending = false, onboarding_company_id = workspace_id
  where id = caller;
  return (select jsonb_build_object('company', to_jsonb(c) - 'settings', 'full_name', full_name_input)
          from public.companies c where c.id = workspace_id);
end;
$$;

revoke all on function public.finish_workspace_setup(text, uuid, text, text, text) from public, anon;
grant execute on function public.finish_workspace_setup(text, uuid, text, text, text) to authenticated;
notify pgrst, 'reload schema';
commit;
