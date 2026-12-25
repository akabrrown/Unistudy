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

-- Slide notes: per-slide reads (table uses slide_id + user_id)
create index if not exists idx_slide_notes_slide_id
  on public.slide_notes (slide_id);

-- Past papers: course/year/exam lookups (bank is source of truth)
create index if not exists idx_past_papers_course_code_year
  on public.past_papers (course_code, year desc);

create index if not exists idx_past_papers_course_code_exam_year
  on public.past_papers (course_code, exam_type, year desc);
