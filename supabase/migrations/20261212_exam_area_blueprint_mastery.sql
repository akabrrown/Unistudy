-- Migration: 20261212_exam_area_blueprint_mastery.sql
-- Description: Blueprint-aware Exam Areas, graded timed mock attempts, and
-- evidence-based mastery keyed by (user_id, course_id, area_key) so progress
-- survives pack regeneration.

-- 0. Ensure the base Exam Focus pack table exists. Environments that never
-- applied 20261119_exam_focus_packs.sql would otherwise fail here with 42P01.
CREATE TABLE IF NOT EXISTS public.exam_focus_packs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  title text NOT NULL,
  raw_areas_input text NOT NULL,
  areas jsonb NOT NULL DEFAULT '[]'::jsonb,
  areas_hash text NOT NULL,
  matched_slides jsonb NOT NULL DEFAULT '[]'::jsonb,
  matched_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  generated_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  study_summary jsonb NOT NULL DEFAULT '[]'::jsonb,
  coverage_gaps jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_exam_focus_packs_user_course
  ON public.exam_focus_packs (user_id, course_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_exam_focus_packs_lookup
  ON public.exam_focus_packs (user_id, course_id, areas_hash);

ALTER TABLE public.exam_focus_packs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can select own exam focus packs" ON public.exam_focus_packs;
DROP POLICY IF EXISTS "Users can insert own exam focus packs" ON public.exam_focus_packs;
DROP POLICY IF EXISTS "Users can update own exam focus packs" ON public.exam_focus_packs;
DROP POLICY IF EXISTS "Users can delete own exam focus packs" ON public.exam_focus_packs;

CREATE POLICY "Users can select own exam focus packs"
  ON public.exam_focus_packs
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own exam focus packs"
  ON public.exam_focus_packs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.courses
      WHERE courses.id = exam_focus_packs.course_id
        AND courses.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update own exam focus packs"
  ON public.exam_focus_packs
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.courses
      WHERE courses.id = exam_focus_packs.course_id
        AND courses.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete own exam focus packs"
  ON public.exam_focus_packs
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- 1. Store the parsed exam blueprint on each pack.
ALTER TABLE public.exam_focus_packs
  ADD COLUMN IF NOT EXISTS blueprint jsonb;

-- 2. Evidence-based mastery per exam area.
CREATE TABLE IF NOT EXISTS public.exam_area_mastery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  area_key text NOT NULL,
  area_title text NOT NULL,
  status text NOT NULL DEFAULT 'unstudied'
    CHECK (status IN ('unstudied', 'reviewing', 'mastered')),
  evidence_score numeric NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0,
  marks_awarded numeric NOT NULL DEFAULT 0,
  marks_available numeric NOT NULL DEFAULT 0,
  ease_factor numeric NOT NULL DEFAULT 2.5,
  interval_days integer NOT NULL DEFAULT 0,
  repetitions integer NOT NULL DEFAULT 0,
  last_reviewed_at timestamptz,
  next_review_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, course_id, area_key)
);

CREATE INDEX IF NOT EXISTS idx_exam_area_mastery_user_course
  ON public.exam_area_mastery (user_id, course_id, next_review_at);

ALTER TABLE public.exam_area_mastery ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can select own exam area mastery" ON public.exam_area_mastery;
DROP POLICY IF EXISTS "Users can insert own exam area mastery" ON public.exam_area_mastery;
DROP POLICY IF EXISTS "Users can update own exam area mastery" ON public.exam_area_mastery;
DROP POLICY IF EXISTS "Users can delete own exam area mastery" ON public.exam_area_mastery;

CREATE POLICY "Users can select own exam area mastery"
  ON public.exam_area_mastery
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.courses
      WHERE courses.id = exam_area_mastery.course_id
        AND courses.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can insert own exam area mastery"
  ON public.exam_area_mastery
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.courses
      WHERE courses.id = exam_area_mastery.course_id
        AND courses.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update own exam area mastery"
  ON public.exam_area_mastery
  FOR UPDATE
  TO authenticated
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.courses
      WHERE courses.id = exam_area_mastery.course_id
        AND courses.user_id = auth.uid()
    )
  )
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.courses
      WHERE courses.id = exam_area_mastery.course_id
        AND courses.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete own exam area mastery"
  ON public.exam_area_mastery
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- 3. Persisted timed mock attempts.
CREATE TABLE IF NOT EXISTS public.exam_mock_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  pack_id uuid REFERENCES public.exam_focus_packs(id) ON DELETE SET NULL,
  blueprint jsonb,
  mock jsonb NOT NULL DEFAULT '{}'::jsonb,
  answers jsonb NOT NULL DEFAULT '[]'::jsonb,
  section_scores jsonb NOT NULL DEFAULT '[]'::jsonb,
  score_awarded numeric,
  score_available numeric,
  percentage integer,
  status text NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'graded')),
  started_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_exam_mock_attempts_user_course
  ON public.exam_mock_attempts (user_id, course_id, started_at DESC);

ALTER TABLE public.exam_mock_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can select own exam mock attempts" ON public.exam_mock_attempts;
DROP POLICY IF EXISTS "Users can insert own exam mock attempts" ON public.exam_mock_attempts;
DROP POLICY IF EXISTS "Users can update own exam mock attempts" ON public.exam_mock_attempts;
DROP POLICY IF EXISTS "Users can delete own exam mock attempts" ON public.exam_mock_attempts;

CREATE POLICY "Users can select own exam mock attempts"
  ON public.exam_mock_attempts
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.courses
      WHERE courses.id = exam_mock_attempts.course_id
        AND courses.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can insert own exam mock attempts"
  ON public.exam_mock_attempts
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.courses
      WHERE courses.id = exam_mock_attempts.course_id
        AND courses.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update own exam mock attempts"
  ON public.exam_mock_attempts
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own exam mock attempts"
  ON public.exam_mock_attempts
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);
