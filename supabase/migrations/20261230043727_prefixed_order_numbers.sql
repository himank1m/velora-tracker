-- Synchrony creates confirmed orders directly in PostgreSQL. Replace only
-- its generated display prefix, leaving the sale UUID, links and history intact.
do $migration$
declare
  definition text := pg_get_functiondef('synchrony.run(uuid,bigint,jsonb)'::regprocedure);
  old_number constant text := $old$'SO-'||sale_id$old$;
  new_number constant text := $new$'VLO-'||sale_id$new$;
begin
  if strpos(definition, old_number) > 0 then
    execute replace(definition, old_number, new_number);
  elsif strpos(definition, new_number) = 0 then
    raise exception 'Unexpected Synchrony order numbering. Check synchrony.run before applying this migration.';
  end if;
end;
$migration$;
