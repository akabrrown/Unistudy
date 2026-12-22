-- Fix analytics data pipeline gaps (additive/safe)
-- Covers: confidence_ratings (missing), quiz_attempts (missing/incomplete), study_sessions schema drift

-- 1) confidence_ratings
create table if not exists public.confidence_ratings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  slide_id uuid not null references public.slides(id) on delete cascade,
  rating integer not null check (rating >= 1 and rating <= 3),
  rated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.confidence_ratings add column if not exists rated_at timestamptz not null default now();
alter table public.confidence_ratings add column if not exists created_at timestamptz not null default now();

create index if not exists idx_confidence_ratings_user_rated_at on public.confidence_ratings(user_id, rated_at desc);
create index if not exists idx_confidence_ratings_user_slide on public.confidence_ratings(user_id, slide_id);

alter table public.confidence_ratings enable row level security;

drop policy if exists "Users can manage their own confidence ratings" on public.confidence_ratings;
create policy "Users can manage their own confidence ratings"
  on public.confidence_ratings
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 2) quiz_attempts
create table if not exists public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  lecture_id uuid references public.lectures(id) on delete cascade,
  course_id uuid references public.courses(id) on delete set null,
  score numeric not null default 0,
  total numeric not null default 0,
  time_taken integer,
  completed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.quiz_attempts add column if not exists course_id uuid references public.courses(id) on delete set null;
alter table public.quiz_attempts add column if not exists time_taken integer;
alter table public.quiz_attempts add column if not exists completed_at timestamptz not null default now();
alter table public.quiz_attempts add column if not exists created_at timestamptz not null default now();

create index if not exists idx_quiz_attempts_user_completed_at on public.quiz_attempts(user_id, completed_at desc);
create index if not exists idx_quiz_attempts_user_lecture on public.quiz_attempts(user_id, lecture_id);
create index if not exists idx_quiz_attempts_user_course on public.quiz_attempts(user_id, course_id);

alter table public.quiz_attempts enable row level security;

drop policy if exists "Users can manage their own quiz attempts" on public.quiz_attempts;
create policy "Users can manage their own quiz attempts"
  on public.quiz_attempts
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 3) study_sessions schema alignment (support both legacy and current app code)
alter table public.study_sessions add column if not exists duration_secs integer;
alter table public.study_sessions add column if not exists session_date date;
alter table public.study_sessions add column if not exists started_at timestamptz;
alter table public.study_sessions add column if not exists duration integer; -- seconds, used by some analytics
alter table public.study_sessions add column if not exists duration_minutes integer;
alter table public.study_sessions add column if not exists start_time timestamptz;
alter table public.study_sessions add column if not exists end_time timestamptz;
alter table public.study_sessions add column if not exists status varchar(20);

-- Backfill newly added columns when possible (guarded for schema variants)
do $$
declare
  has_created_at boolean;
  has_start_time boolean;
  has_started_at boolean;
  has_session_date boolean;
  has_duration_secs boolean;
  has_duration boolean;
  has_duration_minutes boolean;
  ts_expr text;
begin
  select exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='study_sessions' and column_name='created_at'
  ) into has_created_at;
  select exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='study_sessions' and column_name='start_time'
  ) into has_start_time;
  select exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='study_sessions' and column_name='started_at'
  ) into has_started_at;
  select exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='study_sessions' and column_name='session_date'
  ) into has_session_date;
  select exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='study_sessions' and column_name='duration_secs'
  ) into has_duration_secs;
  select exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='study_sessions' and column_name='duration'
  ) into has_duration;
  select exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='study_sessions' and column_name='duration_minutes'
  ) into has_duration_minutes;

  ts_expr := 'coalesce(' ||
    case when has_start_time then 'start_time,' else '' end ||
    case when has_started_at then 'started_at,' else '' end ||
    case when has_created_at then 'created_at,' else '' end ||
    'now())';

  if has_duration_secs and (has_duration or has_duration_minutes) then
    execute format(
      'update public.study_sessions set duration_secs = coalesce(duration_secs%s%s) where duration_secs is null',
      case when has_duration then ', duration' else '' end,
      case when has_duration_minutes then ', case when duration_minutes is not null then duration_minutes * 60 else null end' else '' end
    );
  end if;

  if has_duration and (has_duration_secs or has_duration_minutes) then
    execute format(
      'update public.study_sessions set duration = coalesce(duration%s%s) where duration is null',
      case when has_duration_secs then ', duration_secs' else '' end,
      case when has_duration_minutes then ', case when duration_minutes is not null then duration_minutes * 60 else null end' else '' end
    );
  end if;

  if has_duration_minutes and (has_duration_secs or has_duration) then
    execute format(
      'update public.study_sessions set duration_minutes = coalesce(duration_minutes, case when coalesce(%s%s) is not null then greatest(1, round(coalesce(%s%s)::numeric / 60))::int else null end) where duration_minutes is null',
      case when has_duration_secs then 'duration_secs' else 'null' end,
      case when has_duration then ', duration' else '' end,
      case when has_duration_secs then 'duration_secs' else 'null' end,
      case when has_duration then ', duration' else '' end
    );
  end if;

  if has_session_date then
    execute format('update public.study_sessions set session_date = coalesce(session_date, (%s)::date) where session_date is null', ts_expr);
  end if;

  if has_started_at then
    execute format('update public.study_sessions set started_at = coalesce(started_at, %s) where started_at is null', ts_expr);
  end if;

  if has_start_time then
    execute format('update public.study_sessions set start_time = coalesce(start_time, %s) where start_time is null', ts_expr);
  end if;
end $$;

create index if not exists idx_study_sessions_user_session_date on public.study_sessions(user_id, session_date desc);
create index if not exists idx_study_sessions_user_started_at on public.study_sessions(user_id, started_at desc);

alter table public.study_sessions enable row level security;
drop policy if exists "Users can manage their own study sessions" on public.study_sessions;
create policy "Users can manage their own study sessions"
  on public.study_sessions
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
