-- The linked Finance schema allows only the six original profile labels.
-- Preserve every legacy value. No automatic reassignment or new update grants.
do $$
declare current_check text;
begin
 select pg_get_constraintdef(oid) into current_check
 from pg_constraint where conrelid='public.profiles'::regclass and conname='profiles_role_check';
 if current_check = $legacy$CHECK ((role = ANY (ARRAY['CEO'::text, 'Manager'::text, 'Sales Executive'::text, 'Logistics Officer'::text, 'Company Manager'::text, 'Finance Manager'::text])))$legacy$ then
   alter table public.profiles add constraint profiles_role_check_extended check (
     role in ('CEO','Manager','Sales Executive','Logistics Officer','Company Manager',
              'Finance Manager','Inventory Manager','Logistics Manager'));
   alter table public.profiles drop constraint profiles_role_check;
   alter table public.profiles rename constraint profiles_role_check_extended to profiles_role_check;
 elsif current_check is not null and (position('Inventory Manager' in current_check)=0 or position('Logistics Manager' in current_check)=0) then
   raise exception 'Review the custom profile constraint before enabling Taxonomy departments';
 end if;
end $$;

-- Auth creates a basic profile first. Assignment uses the existing CEO update policy.
create policy taxonomy_department_assignment on public.profiles as restrictive
 for insert to authenticated with check (role not in ('Inventory Manager','Logistics Manager'));
