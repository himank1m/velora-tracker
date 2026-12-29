-- Acquisition and physical arrival can occur on different dates.
alter table public.vehicles add column if not exists acquisition_date date;
