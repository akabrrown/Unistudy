import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

// ------------------------------------------------------------------
// Tiny inline admin check – mirrors the pattern used by other admin routes
// (referrals, ai-infrastructure, etc.).  It extracts the supabase user,
// checks profiles.role = 'admin', and returns the user object or null.
// ------------------------------------------------------------------
async function checkAdmin(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) return null;
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single();
  if (profile?.role !== 'admin') return null;
  return user;
}

// ------------------------------------------------------------------
// 1️⃣  GET  /api/admin/tokens – list tokens (admin‑only)
// ------------------------------------------------------------------
export async function GET(req: NextRequest) {
  const admin = await checkAdmin(req);
  if (!admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from('admin_tokens')
    .select('id, token, credits, max_uses, current_uses, expires_at, created_at')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Admin tokens fetch error:', error);
    return NextResponse.json({ error: 'db_error' }, { status: 500 });
  }

  return NextResponse.json({ tokens: data });
}

// ------------------------------------------------------------------
// 2️⃣  POST /api/admin/tokens – generate a new redeem token
// ------------------------------------------------------------------
export async function POST(req: NextRequest) {
  const admin = await checkAdmin(req);
  if (!admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const { credits = 10, maxUses = 1, expiryDays } = body; // default: +10 AI‑credits, single‑use

  if (typeof credits !== 'number' || credits <= 0) {
    return NextResponse.json({ error: 'invalid_credits' }, { status: 400 });
  }
  if (typeof maxUses !== 'number' || maxUses < 1) {
    return NextResponse.json({ error: 'invalid_max_uses' }, { status: 400 });
  }

  // Build a human‑readable token string (8 uppercase alphanum chars, prefixed UPD‑)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let tokenPart = '';
  for (let i = 0; i < 8; i++) tokenPart += chars[Math.floor(Math.random() * chars.length)];
  const token = `UPD-${tokenPart}`;

  const supabase = await createClient();
  const { error } = await supabase
    .from('admin_tokens')
    .insert({
      token,
      credits,
      max_uses: maxUses,
      // If the admin passed expiryDays, compute an expires_at timestamp.
      // We store the timestamp directly; the RPC that inserts also sets it.
      expires_at: expiryDays
        ? new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000)
        : null,
    });

  if (error) {
    console.error('Admin token create error:', error);
    return NextResponse.json({ error: 'db_error' }, { status: 500 });
  }

  return NextResponse.json({ token, credits, maxUses, expiryDays });
}