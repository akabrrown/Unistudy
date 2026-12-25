-- UniLecture Live: student knowledge memory events.
-- Records understanding ratings, checkpoint outcomes and attention signals
-- per student/lecture so future live sessions can adapt (struggles/mastery
-- summary injected into the tutor system instruction at session start).
-- Apply in the Supabase SQL editor (project zkpaplwboqhlikdmsryx).
-- The app degrades gracefully (no memory) until this is applied.

create table if not exists public.live_knowledge_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  lecture_id uuid references public.lectures(id) on delete cascade,
  event_type text not null check (event_type in ('understanding', 'checkpoint', 'attention', 'teach_back', 'depth')),
  slide_number int,
  topic text,
  score numeric,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_live_knowledge_events_user_created
  on public.live_knowledge_events (user_id, created_at desc);
create index if not exists idx_live_knowledge_events_user_lecture
  on public.live_knowledge_events (user_id, lecture_id, created_at desc);

alter table public.live_knowledge_events enable row level security;

drop policy if exists "Users can manage their own live knowledge events" on public.live_knowledge_events;
create policy "Users can manage their own live knowledge events"
  on public.live_knowledge_events for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

notify pgrst, 'reload schema';
