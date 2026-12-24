import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminApi } from '@/lib/security/adminGuard';
import { getAdminClient } from '@/lib/supabase/admin';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SuspendSchema = z.object({
  userId: z.string().regex(UUID_RE, 'Invalid user id'),
  reason: z.string().trim().max(500).optional(),
});

export async function POST(req: NextRequest) {
  const { error, userId: adminId } = await requireAdminApi();
  if (error) return error;

  try {
    const parsed = SuspendSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid request', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { userId, reason } = parsed.data;

    // `role` is a protected column. Use the service-role client for the admin
    // action and never allow a caller to target their own suspension bypass.
    const supabase = getAdminClient() as any;

    const { error: updateError } = await supabase
      .from('profiles')
      .update({ role: 'suspended' })
      .eq('id', userId);

    if (updateError) {
      return NextResponse.json({ error: 'Failed to suspend user' }, { status: 500 });
    }

    // Server-side session cancellation: ban the auth user so GoTrue refuses
    // token refresh/sign-in. Best-effort — middleware role enforcement remains
    // as the backstop for already-issued access tokens.
    let authBanned = false;
    try {
      const { error: banError } = await supabase.auth.admin.updateUserById(userId, {
        ban_duration: '876000h',
      });
      authBanned = !banError;
      if (banError) console.warn('[admin suspend] auth ban failed:', banError.message);
    } catch (banErr: any) {
      console.warn('[admin suspend] auth ban failed:', banErr?.message || banErr);
    }

    await supabase.from('admin_audit_logs').insert({
      admin_id: adminId,
      action_type: 'USER_SUSPENDED',
      target_id: userId,
      target_type: 'profiles',
      details: { reason: reason || null, authBanned },
    });

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
}
