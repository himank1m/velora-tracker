-- Additive. Existing customer rows and policies are unchanged.
begin;
alter table public.customers add column if not exists account_details jsonb;
notify pgrst, 'reload schema';
commit;
