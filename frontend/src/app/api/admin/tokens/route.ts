import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminApi } from '@/lib/security/adminGuard';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /api/admin/tokens – list recent tokens (admin only, RLS-filtered read)
export async function GET() {
  const { error } = await requireAdminApi();
  if (error) return error;

  const supabase = await createClient();
  const { data, error: dbError } = await supabase
    .from('admin_tokens')
    .select('id, token, credits, max_uses, current_uses, expires_at, revoked_at, created_at')
    .order('created_at', { ascending: false })
    .limit(100);

  if (dbError) {
    console.error('[API /api/admin/tokens] list error:', dbError.message);
    return NextResponse.json({ error: 'db_error' }, { status: 500 });
  }

  return NextResponse.json({ tokens: data ?? [] });
}

// POST /api/admin/tokens – generate a token via the guarded RPC
export async function POST(req: NextRequest) {
  const { error } = await requireAdminApi();
  if (error) return error;

  const body = await req.json().catch(() => null);
  const credits = Number(body?.credits ?? 10);
  const maxUses = Number(body?.maxUses ?? 1);
  const expiryDays =
    body?.expiryDays === undefined || body?.expiryDays === null || body?.expiryDays === ''
      ? null
      : Number(body.expiryDays);

  if (!Number.isInteger(credits) || credits <= 0 || credits > 100000) {
    return NextResponse.json({ error: 'invalid_credits' }, { status: 400 });
  }
  if (!Number.isInteger(maxUses) || maxUses <= 0 || maxUses > 10000) {
    return NextResponse.json({ error: 'invalid_max_uses' }, { status: 400 });
  }
  if (expiryDays !== null && (!Number.isInteger(expiryDays) || expiryDays <= 0 || expiryDays > 3650)) {
    return NextResponse.json({ error: 'invalid_expiry_days' }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error: rpcError } = await supabase.rpc('admin_generate_token', {
    p_credits: credits,
    p_max_uses: maxUses,
    p_expiry_days: expiryDays,
  });

  if (rpcError) {
    console.error('[API /api/admin/tokens] generate error:', rpcError.message);
    const forbidden = rpcError.code === '42501';
    return NextResponse.json(
      { error: forbidden ? 'forbidden' : 'token_generation_failed' },
      { status: forbidden ? 403 : 500 }
    );
  }

  return NextResponse.json(data);
}

// PATCH /api/admin/tokens – revoke a token
export async function PATCH(req: NextRequest) {
  const { error } = await requireAdminApi();
  if (error) return error;

  const body = await req.json().catch(() => null);
  const tokenId = typeof body?.tokenId === 'string' ? body.tokenId.trim() : '';
  if (!UUID_RE.test(tokenId)) {
    return NextResponse.json({ error: 'invalid_token_id' }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error: rpcError } = await supabase.rpc('admin_revoke_token', {
    p_token_id: tokenId,
  });

  if (rpcError) {
    console.error('[API /api/admin/tokens] revoke error:', rpcError.message);
    const forbidden = rpcError.code === '42501';
    return NextResponse.json(
      { error: forbidden ? 'forbidden' : 'revoke_failed' },
      { status: forbidden ? 403 : 500 }
    );
  }

  return NextResponse.json(data);
}
