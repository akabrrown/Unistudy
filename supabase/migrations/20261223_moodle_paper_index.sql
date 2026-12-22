-- Migration: 20261223_moodle_paper_index.sql
-- Description:
--   Local searchable index of the UPSA-Virtual past-questions folder archive.
--   The archive indexer logs in politely (session reuse), reads the folder
--   listing once, and stores file metadata here so searching never re-hits
--   Moodle. Files themselves are downloaded on demand (throttled) by the sync
--   worker. Service-role only: no client access.

CREATE TABLE IF NOT EXISTS public.moodle_paper_index (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  file_url        TEXT NOT NULL UNIQUE,
  filename        TEXT NOT NULL,
  level           TEXT,
  academic_year   TEXT,
  normalized_code TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_moodle_paper_index_code
  ON public.moodle_paper_index (normalized_code);
CREATE INDEX IF NOT EXISTS idx_moodle_paper_index_year
  ON public.moodle_paper_index (academic_year);

ALTER TABLE public.moodle_paper_index ENABLE ROW LEVEL SECURITY;
-- No client policies: sync runs server-side with the service role.

REVOKE ALL ON public.moodle_paper_index FROM anon, authenticated;
GRANT ALL ON public.moodle_paper_index TO service_role;
