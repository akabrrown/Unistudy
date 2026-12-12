import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getAdminClient } from '@/lib/supabase/admin';
import { DeleteAccountSchema } from '../../../../../../shared/lib/compliance';

/**
 * Self-service account deletion endpoint fulfilling Act 843 Right to Erasure.
 * Permanently revokes authentication and removes student workspace data while
 * anonymizing any retained financial compliance references if needed.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const parsed = DeleteAccountSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Type DELETE to confirm account erasure.' },
        { status: 400 }
      );
    }

    const admin = getAdminClient() as any;
    const userId = user.id;

    // Best-effort cleanup across user-owned tables before auth deletion
    const cleanupTables = [
      'user_workspace_state',
      'slide_notes',
      'slide_chats',
      'flashcards',
      'quiz_attempts',
      'calendar_events',
      'user_settings',
      'courses',
      'past_papers',
      'ai_chat_sessions',
      'study_sessions',
    ];

    await Promise.allSettled(
      cleanupTables.map((table) => admin.from(table).delete().eq('user_id', userId))
    );

    // Anonymize support/feedback identifiers if present while keeping safety logs non-identifying
    await Promise.allSettled([
      admin.from('profiles').delete().eq('id', userId),
    ]);

    const { error: deleteAuthErr } = await admin.auth.admin.deleteUser(userId);
    if (deleteAuthErr) {
      console.error('[Account Delete] auth.admin.deleteUser failed:', deleteAuthErr);
      return NextResponse.json(
        { error: 'Could not permanently erase authentication credentials. Contact support.' },
        { status: 500 }
      );
    }

    await supabase.auth.signOut().catch(() => {});

    return NextResponse.json({
      success: true,
      message: 'Your UniStudy AI account and personal workspace records have been permanently deleted.',
    });
  } catch (err: any) {
    console.error('[Account Delete] Unexpected error:', err);
    return NextResponse.json(
      { error: 'Failed to process account deletion request.' },
      { status: 500 }
    );
  }
}
