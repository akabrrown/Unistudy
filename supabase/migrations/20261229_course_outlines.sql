-- Course Outlines (Syllabi) storage with strict owner + course-ownership RLS.
-- Stores parsed weekly schedules, learning outcomes, assessment weights, and
-- lecturer-embedded YouTube/tutorial resources for Course Workspace & UniLecture Live.

CREATE TABLE IF NOT EXISTS public.course_outlines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_filename text,
  outline_data jsonb NOT NULL,
  week_count integer NOT NULL DEFAULT 0,
  resource_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT course_outlines_course _user_unique UNIQUE (course_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_course_outlines_user_course
  ON public.course_outlines (user_id, course_id);

ALTER TABLE public.course_outlines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "course_outlines_select_own" ON public.course_outlines;
CREATE POLICY "course_outlines_select_own"
  ON public.course_outlines
  FOR SELECT
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.courses c
      WHERE c.id = course_outlines.course_id
        AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "course_outlines_insert_own" ON public.course_outlines;
CREATE POLICY "course_outlines_insert_own"
  ON public.course_outlines
  FOR INSERT
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.courses c
      WHERE c.id = course_outlines.course_id
        AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "course_outlines_update_own" ON public.course_outlines;
CREATE POLICY "course_outlines_update_own"
  ON public.course_outlines
  FOR UPDATE
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.courses c
      WHERE c.id = course_outlines.course_id
        AND c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.courses c
      WHERE c.id = course_outlines.course_id
        AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "course_outlines_delete_own" ON public.course_outlines;
CREATE POLICY "course_outlines_delete_own"
  ON public.course_outlines
  FOR DELETE
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.courses c
      WHERE c.id = course_outlines.course_id
        AND c.user_id = auth.uid()
    )
  );
