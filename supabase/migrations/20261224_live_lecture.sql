-- UniLecture Live: session + micro-checkpoint attempt logs.
-- Apply before deploying the matching code (player logs fire-and-forget, so
-- the app keeps working without these tables; rows simply are not recorded).

create table if not exists public.live_lecture_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  lecture_id uuid references public.lectures(id) on delete cascade,
  slide_number int,
  completed_slides int not null default 0,
  duration_seconds int not null default 0,
  finished boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.live_checkpoint_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  lecture_id uuid references public.lectures(id) on delete cascade,
  slide_number int not null,
  question text not null,
  user_answer text,
  passed boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_live_lecture_sessions_user_lecture
  on public.live_lecture_sessions (user_id, lecture_id, created_at desc);
create index if not exists idx_live_checkpoint_attempts_user_lecture
  on public.live_checkpoint_attempts (user_id, lecture_id, created_at desc);

alter table public.live_lecture_sessions enable row level security;
alter table public.live_checkpoint_attempts enable row level security;

drop policy if exists "Users can manage their own live lecture sessions" on public.live_lecture_sessions;
create policy "Users can manage their own live lecture sessions"
  on public.live_lecture_sessions for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can manage their own live checkpoint attempts" on public.live_checkpoint_attempts;
create policy "Users can manage their own live checkpoint attempts"
  on public.live_checkpoint_attempts for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

notify pgrst, 'reload schema';
