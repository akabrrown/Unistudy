-- Migration: 20261212_central_past_paper_bank.sql
-- Description: Make past_papers a true central bank. The daily sync worker ingests
-- papers with no owning user, so user_id must be nullable, and the external KLOK id
-- is stored so paper lookups never need to call KLOK again.

-- 1. Central bank rows are not owned by a single student.
ALTER TABLE public.past_papers ALTER COLUMN user_id DROP NOT NULL;

-- 2. Store the external paper id once, so /api/v1/past-questions/[id] can resolve
-- external ids from the bank instead of re-fetching metadata.
ALTER TABLE public.past_papers ADD COLUMN IF NOT EXISTS klok_id TEXT;

-- 3. Indexes for bank reads and duplicate checks.
CREATE INDEX IF NOT EXISTS idx_past_papers_klok_id
  ON public.past_papers (klok_id)
  WHERE klok_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_past_papers_bank_lookup
  ON public.past_papers (normalized_course_code, year, exam_type);

-- 4. Central bank rows (user_id IS NULL) are shared reading material for every
-- signed-in student. They stay read-only through RLS: writes are performed by the
-- service-role sync worker, and the existing update/delete policies still require
-- user_id = auth.uid().
DROP POLICY IF EXISTS "Read central past paper bank" ON public.past_papers;
CREATE POLICY "Read central past paper bank" ON public.past_papers
FOR SELECT TO authenticated
USING (user_id IS NULL);
