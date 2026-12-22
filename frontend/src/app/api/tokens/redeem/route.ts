import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

// POST /api/tokens/redeem – redeem an AI-credit token for the signed-in user.
// Runs server-side because the auth session lives in httpOnly cookies that the
// browser Supabase client cannot read. The RPC itself derives the owner from
// auth.uid(), validates the token and credits the wallet atomically.
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { success: false, error: 'not_authenticated' },
      { status: 401 }
    );
  }

  const body = await req.json().catch(() => null);
  const token = typeof body?.token === 'string' ? body.token.trim() : '';
  if (!token || token.length > 64) {
    return NextResponse.json({ success: false, error: 'invalid_token' }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('redeem_token_credit', { p_token: token });

  if (error) {
    console.error('[API /api/tokens/redeem] rpc error:', error.message);
    return NextResponse.json({ success: false, error: 'redeem_failed' }, { status: 500 });
  }

  return NextResponse.json(data ?? { success: false, error: 'redeem_failed' });
}
