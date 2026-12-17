-- Migration: 20261213_wallet_rpc_hardening.sql
-- Description:
--   The dual-tier wallet RPCs accept a caller-supplied `p_user_id`. Because they
--   are SECURITY DEFINER and were granted to `authenticated`, any signed-in user
--   could read, refill or drain any other user's wallet by passing a foreign UUID.
--   This migration adds a mandatory ownership assertion to every wallet RPC and
--   pins `search_path` on all SECURITY DEFINER functions touched here.

-- ---------------------------------------------------------------------------
-- Ownership assertion helper (invoker rights, no data access)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assert_wallet_owner(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_role TEXT := auth.role();
BEGIN
  -- Service role (verified server-side flows, webhooks, admin tooling) may act.
  IF v_role = 'service_role' THEN
    RETURN;
  END IF;

  IF v_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'wallet_access_forbidden' USING ERRCODE = '42501';
  END IF;

  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'wallet_access_forbidden' USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.assert_wallet_owner(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assert_wallet_owner(UUID) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- get_or_refill_wallet
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_or_refill_wallet(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_wallet RECORD;
    v_max_free INT := 8;
    v_elapsed INTERVAL;
    v_next_refill TIMESTAMPTZ;
    v_seconds_until INT;
BEGIN
    PERFORM public.assert_wallet_owner(p_user_id);

    SELECT * INTO v_wallet
    FROM public.credit_wallets
    WHERE user_id = p_user_id;

    IF NOT FOUND THEN
        INSERT INTO public.credit_wallets (user_id, balance, total_earned, free_passes, free_passes_refreshed_at, tier, welcome_bonus_claimed, updated_at)
        VALUES (p_user_id, 20, 20, 8, NOW(), 'free', TRUE, NOW())
        RETURNING * INTO v_wallet;
    END IF;

    IF v_wallet.tier = 'pro' THEN
        v_max_free := 25;
    ELSE
        v_max_free := 8;
    END IF;

    v_elapsed := NOW() - COALESCE(v_wallet.free_passes_refreshed_at, NOW() - INTERVAL '7 hours');

    IF v_elapsed >= INTERVAL '6 hours' THEN
        UPDATE public.credit_wallets
        SET free_passes = v_max_free,
            free_passes_refreshed_at = NOW(),
            updated_at = NOW()
        WHERE user_id = p_user_id
        RETURNING * INTO v_wallet;
    END IF;

    v_next_refill := v_wallet.free_passes_refreshed_at + INTERVAL '6 hours';
    v_seconds_until := GREATEST(0, EXTRACT(EPOCH FROM (v_next_refill - NOW()))::INT);

    RETURN jsonb_build_object(
        'success', true,
        'user_id', p_user_id,
        'free_passes', v_wallet.free_passes,
        'free_passes_limit', v_max_free,
        'paid_credits', v_wallet.balance,
        'total_available', v_wallet.free_passes + v_wallet.balance,
        'tier', v_wallet.tier,
        'next_refill_at', v_next_refill,
        'seconds_until_refill', v_seconds_until
    );
END;
$$;

-- ---------------------------------------------------------------------------
-- consume_ai_credit_dual_tier
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.consume_ai_credit_dual_tier(
    p_user_id UUID,
    p_amount INTEGER DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_wallet RECORD;
    v_max_free INT := 8;
    v_elapsed INTERVAL;
    v_free_passes INT;
    v_paid_balance INT;
    v_deducted_from TEXT := 'none';
    v_next_refill TIMESTAMPTZ;
    v_seconds_until INT;
    v_needed INT := GREATEST(1, COALESCE(p_amount, 1));
BEGIN
    PERFORM public.assert_wallet_owner(p_user_id);

    SELECT * INTO v_wallet
    FROM public.credit_wallets
    WHERE user_id = p_user_id;

    IF NOT FOUND THEN
        INSERT INTO public.credit_wallets (user_id, balance, total_earned, free_passes, free_passes_refreshed_at, tier, welcome_bonus_claimed, updated_at)
        VALUES (p_user_id, 20, 20, 8, NOW(), 'free', TRUE, NOW())
        RETURNING * INTO v_wallet;
    END IF;

    IF v_wallet.tier = 'pro' THEN
        v_max_free := 25;
    ELSE
        v_max_free := 8;
    END IF;

    v_elapsed := NOW() - COALESCE(v_wallet.free_passes_refreshed_at, NOW() - INTERVAL '7 hours');
    IF v_elapsed >= INTERVAL '6 hours' THEN
        v_wallet.free_passes := v_max_free;
        v_wallet.free_passes_refreshed_at := NOW();
    END IF;

    v_free_passes := v_wallet.free_passes;
    v_paid_balance := v_wallet.balance;

    IF (v_free_passes + v_paid_balance) < v_needed THEN
        v_next_refill := v_wallet.free_passes_refreshed_at + INTERVAL '6 hours';
        v_seconds_until := GREATEST(0, EXTRACT(EPOCH FROM (v_next_refill - NOW()))::INT);

        RETURN jsonb_build_object(
            'allowed', false,
            'reason', 'insufficient_credits',
            'free_passes', v_free_passes,
            'free_passes_limit', v_max_free,
            'paid_credits', v_paid_balance,
            'total_available', v_free_passes + v_paid_balance,
            'seconds_until_refill', v_seconds_until,
            'next_refill_at', v_next_refill
        );
    END IF;

    IF v_free_passes >= v_needed THEN
        v_free_passes := v_free_passes - v_needed;
        v_deducted_from := 'free';
    ELSE
        IF v_free_passes > 0 THEN
            v_needed := v_needed - v_free_passes;
            v_free_passes := 0;
            v_paid_balance := v_paid_balance - v_needed;
            v_deducted_from := 'mixed';
        ELSE
            v_paid_balance := v_paid_balance - v_needed;
            v_deducted_from := 'paid';
        END IF;
    END IF;

    UPDATE public.credit_wallets
    SET free_passes = v_free_passes,
        balance = v_paid_balance,
        free_passes_refreshed_at = v_wallet.free_passes_refreshed_at,
        updated_at = NOW()
    WHERE user_id = p_user_id;

    v_next_refill := v_wallet.free_passes_refreshed_at + INTERVAL '6 hours';
    v_seconds_until := GREATEST(0, EXTRACT(EPOCH FROM (v_next_refill - NOW()))::INT);

    RETURN jsonb_build_object(
        'allowed', true,
        'deducted_from', v_deducted_from,
        'amount_deducted', v_needed,
        'free_passes', v_free_passes,
        'free_passes_limit', v_max_free,
        'paid_credits', v_paid_balance,
        'total_available', v_free_passes + v_paid_balance,
        'seconds_until_refill', v_seconds_until,
        'next_refill_at', v_next_refill
    );
END;
$$;

-- ---------------------------------------------------------------------------
-- claim_welcome_bonus
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_welcome_bonus(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_claimed BOOLEAN := FALSE;
    v_balance INT := 0;
BEGIN
    PERFORM public.assert_wallet_owner(p_user_id);

    SELECT COALESCE(welcome_bonus_claimed, FALSE), COALESCE(balance, 0)
    INTO v_claimed, v_balance
    FROM public.credit_wallets
    WHERE user_id = p_user_id;

    IF v_claimed IS TRUE THEN
        RETURN jsonb_build_object(
            'success', false,
            'reason', 'already_claimed',
            'balance', v_balance
        );
    END IF;

    INSERT INTO public.credit_wallets (user_id, balance, total_earned, welcome_bonus_claimed, updated_at)
    VALUES (p_user_id, 20, 20, TRUE, NOW())
    ON CONFLICT (user_id) DO UPDATE
    SET balance = credit_wallets.balance + 20,
        total_earned = COALESCE(credit_wallets.total_earned, 0) + 20,
        welcome_bonus_claimed = TRUE,
        updated_at = NOW()
    RETURNING balance INTO v_balance;

    RETURN jsonb_build_object(
        'success', true,
        'bonus_credits', 20,
        'balance', v_balance
    );
END;
$$;

-- ---------------------------------------------------------------------------
-- increment_credit_wallet (service role only, hardened)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.increment_credit_wallet(p_user_id UUID, p_amount INTEGER)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF COALESCE(p_amount, 0) <= 0 THEN
        RAISE EXCEPTION 'invalid_credit_amount' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.credit_wallets (user_id, balance, updated_at)
    VALUES (p_user_id, p_amount, now())
    ON CONFLICT (user_id)
    DO UPDATE SET
        balance = public.credit_wallets.balance + EXCLUDED.balance,
        updated_at = EXCLUDED.updated_at;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_credit_wallet(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_credit_wallet(UUID, INTEGER) TO service_role;

-- Re-assert self-scoped grants (CREATE OR REPLACE keeps them, this is explicit).
GRANT EXECUTE ON FUNCTION public.get_or_refill_wallet(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.consume_ai_credit_dual_tier(UUID, INTEGER) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_welcome_bonus(UUID) TO authenticated, service_role;
