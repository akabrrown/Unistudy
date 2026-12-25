-- Step 13 (scalability, no new infra): follow-up hot-path indexes.
-- Safe to run multiple times (IF NOT EXISTS). Apply on the production Supabase project.

-- Flashcards/quiz questions are read by lecture_id and user_id.
create index if not exists idx_flashcards_lecture_user
  on public.flashcards (lecture_id, user_id);

create index if not exists idx_flashcards_user_next_review
  on public.flashcards (user_id, next_review);

create index if not exists idx_quiz_questions_lecture_id
  on public.quiz_questions (lecture_id);

-- Calendar events are read per user/date.
create index if not exists idx_calendar_events_user_date
  on public.calendar_events (user_id, date);
