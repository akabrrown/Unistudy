-- Step 3 (scalability, no new infra): hot-path indexes for common read patterns.
-- Safe to run multiple times (IF NOT EXISTS). Apply on the production Supabase project.

-- Lectures: course detail/list and "latest lecture" lookups
create index if not exists idx_lectures_course_created_at
  on public.lectures (course_id, created_at desc);

create index if not exists idx_lectures_course_id
  on public.lectures (course_id);

-- Slides: lecture slide reads, ordering, and image-render checks
create index if not exists idx_slides_lecture_slide_number
  on public.slides (lecture_id, slide_number);

create index if not exists idx_slides_lecture_id
  on public.slides (lecture_id);

-- Slide notes: per-lecture reads
create index if not exists idx_slide_notes_lecture_id
  on public.slide_notes (lecture_id);

-- Past papers: course/year/exam lookups (bank is source of truth)
create index if not exists idx_past_papers_course_code_year
  on public.past_papers (course_code, year desc);

create index if not exists idx_past_papers_course_code_exam_year
  on public.past_papers (course_code, exam_type, year desc);

-- Credit wallet transactions: user history reads
create index if not exists idx_credit_wallet_transactions_user_created
  on public.credit_wallet_transactions (user_id, created_at desc);

-- Quiz attempts / flashcards: user scoped reads
create index if not exists idx_quiz_attempts_user_created
  on public.quiz_attempts (user_id, created_at desc);

create index if not exists idx_flashcard_decks_user_created
  on public.flashcard_decks (user_id, created_at desc);
