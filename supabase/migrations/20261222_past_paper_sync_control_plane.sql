-- Past-paper sync control plane: single-flight lock, per-course cooldown/rotation, observability.
-- Apply with pending past-paper fixes and deploy the matching sync route/ingestion code:
--   - supabase/migrations/20261220_past_papers_upload_schema_fix.sql
--   - frontend/src/app/api/cron/sync-past-papers/route.ts
--   - frontend/src/lib/past-papers/ingestion.ts
-- Service-role only (server-side sync). No client RLS policies.

create table if not exists public.integration_sync_locks (
  name text primary key,
  locked_until timestamptz not null,
  locked_by text,
  meta jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.integration_sync_locks enable row level security;
-- No client policies: service-role bypasses RLS; anon/authenticated clients have no access.

create table if not exists public.past_paper_sync_state (
  course_code text primary key,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_status text,
  last_error text,
  papers_found integer not null default 0,
  papers_ingested integer not null default 0,
  consecutive_failures integer not null default 0,
  next_retry_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.past_paper_sync_state enable row level security;
-- No client policies: service-role only.

create index if not exists idx_past_paper_sync_state_retry
  on public.past_paper_sync_state (next_retry_at, last_attempt_at);

-- Defensive: ensure klok_id exists/indexed for fast "already ingested" lookups.
-- (20261212_central_past_paper_bank.sql also adds this; this keeps fresh/partial envs safe.)
alter table if exists public.past_papers
  add column if not exists klok_id text;

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'past_papers'
      and column_name = 'klok_id'
  ) then
    execute 'create index if not exists idx_past_papers_klok_id on public.past_papers (klok_id) where klok_id is not null';
  end if;
end $$;
