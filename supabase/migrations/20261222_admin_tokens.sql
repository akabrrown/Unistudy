-- Migration: 20261222_admin_tokens.sql
-- Description:
--   Admin-generated redeem tokens for AI credits.
--   - Admins mint one-off (or multi-use) tokens with a credit value and
--     optional expiry. Generation and revocation are SECURITY DEFINER RPCs
--     that assert public.is_admin() and write an admin_audit_logs entry.
--   - Students redeem a token through redeem_token_credit(text). The function
--     derives the owner from auth.uid() (never a caller-supplied id), locks the
--     token row to prevent double-spend, and credits the wallet atomically.
--   - Every attempt is logged to token_redemption_attempts (admin-visible;
--     users can see their own) and throttled per user.
--   - RLS is enabled on both tables. admin_tokens: admin read only, writes go
--     through the definer RPCs. Attempts: own read + admin read, no client writes.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
-- Repair partial runs: CREATE TABLE IF NOT EXISTS never adds missing columns,
-- so an older version of this table may exist without the newer columns.
ALTER TABLE IF EXISTS public.admin_tokens
  ADD COLUMN IF NOT EXISTS token        TEXT,
  ADD COLUMN IF NOT EXISTS credits      INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_uses     INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS current_uses INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS expires_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS revoked_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_by   UUID,
  ADD COLUMN IF NOT EXISTS created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE IF EXISTS public.token_redemption_attempts
  ADD COLUMN IF NOT EXISTS token_id      UUID,
  ADD COLUMN IF NOT EXISTS user_id       UUID,
  ADD COLUMN IF NOT EXISTS success       BOOLEAN,
  ADD COLUMN IF NOT EXISTS reason        TEXT,
  ADD COLUMN IF NOT EXISTS credits       INTEGER,
  ADD COLUMN IF NOT EXISTS token_preview TEXT,
  ADD COLUMN IF NOT EXISTS created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.admin_tokens (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token        TEXT NOT NULL UNIQUE,
  credits      INTEGER NOT NULL DEFAULT 0 CHECK (credits > 0),
  max_uses     INTEGER NOT NULL DEFAULT 1 CHECK (max_uses > 0),
  current_uses INTEGER NOT NULL DEFAULT 0,
  expires_at   TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  created_by   UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.token_redemption_attempts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_id      UUID REFERENCES public.admin_tokens(id) ON DELETE SET NULL,
  user_id       UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  success       BOOLEAN NOT NULL,
  reason        TEXT,
  credits       INTEGER,
  token_preview TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_tokens_created_by
  ON public.admin_tokens (created_by);
CREATE INDEX IF NOT EXISTS idx_admin_tokens_active
  ON public.admin_tokens (expires_at) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_token_attempts_user_time
  ON public.token_redemption_attempts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_token_attempts_token
  ON public.token_redemption_attempts (token_id);

-- ---------------------------------------------------------------------------
-- 2. RLS
-- ---------------------------------------------------------------------------
ALTER TABLE public.admin_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.token_redemption_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can read tokens" ON public.admin_tokens;
CREATE POLICY "Admins can read tokens"
  ON public.admin_tokens FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Users can read own redemption attempts" ON public.token_redemption_attempts;
CREATE POLICY "Users can read own redemption attempts"
  ON public.token_redemption_attempts FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Admins can read redemption attempts" ON public.token_redemption_attempts;
CREATE POLICY "Admins can read redemption attempts"
  ON public.token_redemption_attempts FOR SELECT TO authenticated
  USING (public.is_admin());

-- Writes only happen through the SECURITY DEFINER RPCs below.
REVOKE INSERT, UPDATE, DELETE ON public.admin_tokens FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.token_redemption_attempts FROM anon, authenticated;
GRANT SELECT ON public.admin_tokens TO authenticated;
GRANT SELECT ON public.token_redemption_attempts TO authenticated;
GRANT ALL ON public.admin_tokens TO service_role;
GRANT ALL ON public.token_redemption_attempts TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Student redemption
-- ---------------------------------------------------------------------------
-- Drop first: an older version may exist with a different signature/return type.
DROP FUNCTION IF EXISTS public.redeem_token_credit(TEXT);

CREATE OR REPLACE FUNCTION public.redeem_token_credit(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid           UUID := auth.uid();
  v_input         TEXT := upper(btrim(coalesce(p_token, '')));
  v_token         public.admin_tokens%ROWTYPE;
  v_new_balance   INTEGER;
  v_recent_tries  INTEGER;
  v_preview       TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'not_authenticated');
  END IF;

  IF v_input = '' OR length(v_input) > 64 THEN
    RETURN jsonb_build_object('success', false, 'error', 'invalid_token');
  END IF;

  -- Throttle: 15 attempts per 10 minutes per user.
  SELECT count(*) INTO v_recent_tries
  FROM public.token_redemption_attempts
  WHERE user_id = v_uid AND created_at > now() - interval '10 minutes';
  IF v_recent_tries >= 15 THEN
    RETURN jsonb_build_object('success', false, 'error', 'rate_limited');
  END IF;

  v_preview := left(v_input, 12);

  -- Row lock serialises concurrent redemptions of the same token.
  SELECT * INTO v_token
  FROM public.admin_tokens
  WHERE token = v_input
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.token_redemption_attempts (user_id, success, reason, token_preview)
    VALUES (v_uid, false, 'invalid_token', v_preview);
    RETURN jsonb_build_object('success', false, 'error', 'invalid_token');
  END IF;

  IF v_token.revoked_at IS NOT NULL THEN
    INSERT INTO public.token_redemption_attempts (token_id, user_id, success, reason, token_preview)
    VALUES (v_token.id, v_uid, false, 'token_revoked', v_preview);
    RETURN jsonb_build_object('success', false, 'error', 'token_revoked');
  END IF;

  IF v_token.expires_at IS NOT NULL AND v_token.expires_at <= now() THEN
    INSERT INTO public.token_redemption_attempts (token_id, user_id, success, reason, token_preview)
    VALUES (v_token.id, v_uid, false, 'token_expired', v_preview);
    RETURN jsonb_build_object('success', false, 'error', 'token_expired');
  END IF;

  IF v_token.current_uses >= v_token.max_uses THEN
    INSERT INTO public.token_redemption_attempts (token_id, user_id, success, reason, token_preview)
    VALUES (v_token.id, v_uid, false, 'token_exhausted', v_preview);
    RETURN jsonb_build_object('success', false, 'error', 'token_exhausted');
  END IF;

  UPDATE public.admin_tokens
     SET current_uses = current_uses + 1,
         updated_at   = now()
   WHERE id = v_token.id;

  -- Credit the wallet atomically. Only core columns are used so this works
  -- on every environment (some deployments lack optional columns like
  -- total_earned).
  INSERT INTO public.credit_wallets (user_id, balance, updated_at)
  VALUES (v_uid, v_token.credits, now())
  ON CONFLICT (user_id) DO UPDATE
    SET balance    = public.credit_wallets.balance + EXCLUDED.balance,
        updated_at = now()
  RETURNING balance INTO v_new_balance;

  INSERT INTO public.token_redemption_attempts (token_id, user_id, success, credits, token_preview)
  VALUES (v_token.id, v_uid, true, v_token.credits, v_preview);

  RETURN jsonb_build_object(
    'success', true,
    'credits_added', v_token.credits,
    'new_balance', v_new_balance
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Admin: generate / revoke
-- ---------------------------------------------------------------------------
-- Drop first: earlier versions returned TABLE(token TEXT) and CREATE OR
-- REPLACE cannot change a function's return type.
DROP FUNCTION IF EXISTS public.admin_generate_token(INTEGER, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.admin_revoke_token(UUID);

CREATE OR REPLACE FUNCTION public.admin_generate_token(
  p_credits     INTEGER,
  p_max_uses    INTEGER DEFAULT 1,
  p_expiry_days INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     UUID := auth.uid();
  v_token   TEXT;
  v_id      UUID;
  v_expires TIMESTAMPTZ;
  v_try     INTEGER := 0;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied: administrator role required' USING ERRCODE = '42501';
  END IF;

  IF p_credits IS NULL OR p_credits <= 0 OR p_credits > 100000 THEN
    RAISE EXCEPTION 'invalid_credits' USING ERRCODE = '22023';
  END IF;
  IF p_max_uses IS NULL OR p_max_uses <= 0 OR p_max_uses > 10000 THEN
    RAISE EXCEPTION 'invalid_max_uses' USING ERRCODE = '22023';
  END IF;
  IF p_expiry_days IS NOT NULL AND (p_expiry_days <= 0 OR p_expiry_days > 3650) THEN
    RAISE EXCEPTION 'invalid_expiry_days' USING ERRCODE = '22023';
  END IF;

  v_expires := CASE WHEN p_expiry_days IS NOT NULL
                    THEN now() + (p_expiry_days || ' days')::interval
                    ELSE NULL END;

  LOOP
    v_try := v_try + 1;
    v_token := 'UPD-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    BEGIN
      INSERT INTO public.admin_tokens (token, credits, max_uses, expires_at, created_by)
      VALUES (v_token, p_credits, p_max_uses, v_expires, v_uid)
      RETURNING id INTO v_id;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_try >= 5 THEN
        RAISE EXCEPTION 'token_generation_failed' USING ERRCODE = '23505';
      END IF;
    END;
  END LOOP;

  INSERT INTO public.admin_audit_logs (admin_id, action_type, target_id, target_type, details)
  VALUES (v_uid, 'TOKEN_GENERATE', v_id, 'admin_tokens',
          jsonb_build_object('token', v_token, 'credits', p_credits,
                             'max_uses', p_max_uses, 'expiry_days', p_expiry_days));

  RETURN jsonb_build_object(
    'id', v_id,
    'token', v_token,
    'credits', p_credits,
    'max_uses', p_max_uses,
    'expires_at', v_expires
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_revoke_token(p_token_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid      UUID := auth.uid();
  v_revoked  UUID;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied: administrator role required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.admin_tokens
     SET revoked_at = now(), updated_at = now()
   WHERE id = p_token_id AND revoked_at IS NULL
   RETURNING id INTO v_revoked;

  IF v_revoked IS NULL THEN
    RETURN jsonb_build_object('success', true, 'revoked', false);
  END IF;

  INSERT INTO public.admin_audit_logs (admin_id, action_type, target_id, target_type, details)
  VALUES (v_uid, 'TOKEN_REVOKE', v_revoked, 'admin_tokens', jsonb_build_object('token_id', v_revoked));

  RETURN jsonb_build_object('success', true, 'revoked', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.redeem_token_credit(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_token_credit(TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_generate_token(INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_generate_token(INTEGER, INTEGER, INTEGER) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_revoke_token(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_revoke_token(UUID) TO authenticated, service_role;
