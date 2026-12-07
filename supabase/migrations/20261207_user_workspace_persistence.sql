-- Migration: 20261207_user_workspace_persistence.sql
-- Description: Per-user persistent workspace state for Math Solver, Math Graph,
-- MathJS Evaluator, and saved search/filter states across refresh and logout/login.

CREATE TABLE IF NOT EXISTS public.user_workspace_state (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (
    scope IN (
      'math_solver',
      'math_graph',
      'math_evaluator',
      'past_papers_filters',
      'courses_filters',
      'exam_areas_filters',
      'exam_areas_mastery',
      'youtube_filters'
    )
  ),
  state JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, scope)
);

CREATE INDEX IF NOT EXISTS idx_user_workspace_state_updated
  ON public.user_workspace_state (user_id, updated_at DESC);

ALTER TABLE public.user_workspace_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own workspace state" ON public.user_workspace_state;
CREATE POLICY "Users manage own workspace state"
  ON public.user_workspace_state
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
