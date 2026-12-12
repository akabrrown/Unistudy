-- Migration: 20261207_legal_compliance_consent_and_takedowns.sql
-- Description: Persist clickwrap Terms/Privacy consent timestamps & versions on profiles,
-- and store copyright / restricted-exam takedown notices with strict RLS.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS privacy_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS terms_version TEXT,
  ADD COLUMN IF NOT EXISTS age_or_guardian_confirmed_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.copyright_takedown_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submitted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reporter_name TEXT NOT NULL,
  reporter_email TEXT NOT NULL,
  reporter_role TEXT NOT NULL,
  target_url_or_title TEXT NOT NULL,
  course_code TEXT,
  reason TEXT NOT NULL CHECK (reason IN ('copyright', 'confidential_exam', 'privacy', 'other')),
  details TEXT NOT NULL,
  good_faith_confirmed BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'removed', 'rejected')),
  resolution_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_takedown_reports_status_created
  ON public.copyright_takedown_reports (status, created_at DESC);

ALTER TABLE public.copyright_takedown_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own takedown reports" ON public.copyright_takedown_reports;
CREATE POLICY "Users can view their own takedown reports"
  ON public.copyright_takedown_reports
  FOR SELECT
  TO authenticated
  USING (auth.uid() = submitted_by);

DROP POLICY IF EXISTS "Admins manage all takedown reports" ON public.copyright_takedown_reports;
CREATE POLICY "Admins manage all takedown reports"
  ON public.copyright_takedown_reports
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = auth.uid() AND profiles.role = 'admin'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = auth.uid() AND profiles.role = 'admin'
    )
  );
