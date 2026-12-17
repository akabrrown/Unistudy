-- Migration: 20261213_payment_events.sql
-- Description:
--   Idempotency ledger for payment provider webhooks. Paystack retries delivery
--   until it receives a 200, so the previous implementation could grant credits
--   or plans more than once for a single `data.reference`. Every webhook now
--   inserts here first; a duplicate key means "already processed, acknowledge".

CREATE TABLE IF NOT EXISTS public.payment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL DEFAULT 'paystack',
  reference TEXT NOT NULL,
  event_type TEXT NOT NULL,
  amount_pesewas BIGINT,
  user_id UUID,
  payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT payment_events_unique_delivery UNIQUE (provider, reference, event_type)
);

CREATE INDEX IF NOT EXISTS payment_events_reference_idx
  ON public.payment_events (provider, reference);

ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;

-- Intentionally no client policy. Webhooks use the service role, which bypasses RLS.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'payment_events'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.payment_events', r.policyname);
  END LOOP;
END $$;

-- Retire the client-facing duplicate-recording path on the legacy transactions
-- table: no anonymous or authenticated writes are ever legitimate.
DO $$
BEGIN
  IF to_regclass('public.payment_transactions') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE ON public.payment_transactions FROM anon, authenticated';
  END IF;
END $$;
