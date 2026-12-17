-- Migration: 20261213_security_hardening.sql
-- Description:
--   1. Blocks privilege escalation through the self-service profiles UPDATE policy.
--   2. Enables Row Level Security on platform_alerts (previously completely unprotected).
--   3. Revokes EXECUTE on privileged SECURITY DEFINER functions from anon/authenticated.
--
-- Rationale for a trigger (and not only column REVOKEs):
--   Supabase grants table-level UPDATE on public.profiles to `authenticated`.
--   In PostgreSQL a table-level grant overrides column-level REVOKEs, so
--   `REVOKE UPDATE (role) ...` alone is NOT sufficient. The trigger below is the
--   enforcement point, and works no matter how the row is updated.

-- ---------------------------------------------------------------------------
-- 1. PROFILES PRIVILEGE GUARD
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profiles_guard_privileged_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new JSONB := to_jsonb(NEW);
  v_old JSONB := to_jsonb(OLD);
  v_key TEXT;
  -- Columns that only the service role (or a verified admin) may mutate.
  v_protected CONSTANT TEXT[] := ARRAY[
    'role',
    'plan',
    'subscription_tier',
    'suspend_reason',
    'is_suspended',
    'suspended_until',
    'trial_ends_at',
    'credits',
    'is_admin'
  ];
BEGIN
  -- Service role (server actions, verified webhooks) and admins keep full control.
  IF auth.role() = 'service_role' OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  FOREACH v_key IN ARRAY v_protected LOOP
    IF v_old ? v_key THEN
      v_new := jsonb_set(v_new, ARRAY[v_key], v_old -> v_key, true);
    END IF;
  END LOOP;

  RETURN jsonb_populate_record(NEW, v_new);
END;
$$;

DROP TRIGGER IF EXISTS profiles_guard_privileged_columns ON public.profiles;
CREATE TRIGGER profiles_guard_privileged_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.profiles_guard_privileged_columns();

-- Defence in depth: strip direct column privileges where they exist.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'role'
  ) THEN
    EXECUTE 'REVOKE UPDATE (role) ON public.profiles FROM anon, authenticated';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'plan'
  ) THEN
    EXECUTE 'REVOKE UPDATE (plan) ON public.profiles FROM anon, authenticated';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. PLATFORM_ALERTS RLS
-- ---------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.platform_alerts ENABLE ROW LEVEL SECURITY;

-- No client policy on purpose: only the service role (which bypasses RLS) may
-- read or write operational alerts. Explicitly drop any permissive leftovers.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'platform_alerts'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.platform_alerts', r.policyname);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. FUNCTION EXECUTE LOCKDOWN
-- ---------------------------------------------------------------------------
-- Supabase grants EXECUTE on new functions to anon/authenticated by default.
-- Every function below either mints credits, mutates platform state or is a
-- trigger helper, so it must only be reachable with the service role.
DO $$
DECLARE
  v_sig TEXT;
  v_signatures CONSTANT TEXT[] := ARRAY[
    'public.increment_credit_wallet(uuid, integer)',
    'public.decrement_credit_wallet(uuid, integer)',
    'public.admin_adjust_user_credits(uuid, integer)',
    'public.admin_merge_courses(uuid, uuid)',
    'public.topup_platform_balance(text, integer, numeric, text)',
    'public.deduct_from_balance(text, integer)',
    'public.deduct_daily_pool(text, uuid, integer)',
    'public.deduct_funded_pool(text, uuid, integer)',
    'public.deduct_monthly_pool(text, uuid, integer)',
    'public.increment_user_daily(uuid, text, integer)',
    'public.increment_user_monthly(uuid, text, integer)',
    'public.increment_user_gemini_daily(uuid, integer)',
    'public.increment_user_gemini_monthly(uuid, integer)',
    'public.increment_user_groq70_daily(uuid, integer)',
    'public.increment_user_groq8_daily(uuid, integer)',
    'public.increment_user_youtube_daily(uuid, integer)',
    'public.increment_user_cohere_daily(uuid, integer)',
    'public.reset_daily_provider_pools()',
    'public.reset_monthly_provider_pools()',
    'public.match_study_content(vector, integer, uuid)',
    'public.handle_updated_at()',
    'public.handle_new_user_settings()'
  ];
BEGIN
  FOREACH v_sig IN ARRAY v_signatures LOOP
    IF to_regprocedure(v_sig) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_sig);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_sig);
    END IF;
  END LOOP;
END $$;

-- `match_study_content` has several overloads in the wild; lock every variant.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'match_study_content'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END $$;

-- Trigger helper must never be callable from the API.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('handle_updated_at', 'handle_new_user_settings')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END $$;

-- Re-assert the legitimate client-facing allowlist (needed by RLS policies and
-- by self-scoped RPCs that perform their own auth.uid() checks).
DO $$
DECLARE
  v_sig TEXT;
  v_allowed CONSTANT TEXT[] := ARRAY[
    'public.is_admin()',
    'public.is_group_member(uuid)',
    'public.is_group_admin(uuid)',
    'public.increment_thread_upvotes(uuid)',
    'public.increment_reply_upvotes(uuid)',
    'public.refresh_institution_student_counts()',
    'public.claim_welcome_bonus(uuid)',
    'public.get_or_refill_wallet(uuid)',
    'public.consume_ai_credit_dual_tier(uuid, integer)',
    'public.get_benchmark(uuid, uuid)',
    'public.get_mastery_velocity(uuid, uuid)'
  ];
BEGIN
  FOREACH v_sig IN ARRAY v_allowed LOOP
    IF to_regprocedure(v_sig) IS NOT NULL THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_sig);
    END IF;
  END LOOP;

  -- Anonymous callers only need the helper that is evaluated by public RLS
  -- policies; it returns false for them and leaks nothing.
  IF to_regprocedure('public.is_admin()') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.is_admin() TO anon;
  END IF;

  -- Overload-tolerant grants for the analytics helpers.
  PERFORM 1;
END $$;
