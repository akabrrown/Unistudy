-- Rename past_papers.klok_id -> archive_file_id.
-- The column stores UniStudy's own UPSA-Virtual archive file ids since the
-- external KLOK source was removed. Apply this BEFORE deploying the matching
-- code change (which references archive_file_id).

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'past_papers'
      and column_name = 'klok_id'
  ) then
    alter table public.past_papers rename column klok_id to archive_file_id;
  end if;
end $$;

do $$
begin
  if exists (
    select 1 from pg_indexes
    where schemaname = 'public'
      and indexname = 'idx_past_papers_klok_id'
  ) then
    alter index public.idx_past_papers_klok_id rename to idx_past_papers_archive_file_id;
  end if;
end $$;

comment on column public.past_papers.archive_file_id is
  'UPSA-Virtual archive file id (base64url of the pluginfile path or full URL) for banked past papers.';

notify pgrst, 'reload schema';
