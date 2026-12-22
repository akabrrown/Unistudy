import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

const ProgressPatchSchema = z.object({
  welcomeCompletedAt: z.string().nullable().optional(),
  welcomeDismissedAt: z.string().nullable().optional(),
  checklistDismissedAt: z.string().nullable().optional(),
  tours: z.record(z.string(), z.any()).optional(),
  checklist: z.record(z.string(), z.any()).optional(),
  lastTutorialKey: z.string().nullable().optional(),
});

function isMissingTable(err: unknown) {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as any).code || '');
  const msg = String((err as any).message || '').toLowerCase();
  return code === '42P01' || code === 'PGRST205' || (msg.includes('user_onboarding_progress') && msg.includes('does not exist'));
}

const defaultProgress = () => ({
  welcomeCompletedAt: null,
  welcomeDismissedAt: null,
  checklistDismissedAt: null,
  tours: {},
  checklist: {},
  lastTutorialKey: null,
  updatedAt: null,
});

export async function GET() {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authErr } = await supabase.auth.getUser();
    if (authErr || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { data, error } = await (supabase.from('user_onboarding_progress') as any)
      .select('*')
      .eq('user_id', user.id)
      .maybeSingle();

    if (error) {
      if (isMissingTable(error)) return NextResponse.json({ progress: defaultProgress(), available: false });
      console.error('[onboarding/progress] GET', error);
      return NextResponse.json({ error: 'Failed to load onboarding progress' }, { status: 500 });
    }

    if (!data) return NextResponse.json({ progress: defaultProgress(), available: true });

    return NextResponse.json({
      progress: {
        welcomeCompletedAt: data.welcome_completed_at,
        welcomeDismissedAt: data.welcome_dismissed_at,
        checklistDismissedAt: data.checklist_dismissed_at,
        tours: data.tours || {},
        checklist: data.checklist || {},
        lastTutorialKey: data.last_tutorial_key || null,
        updatedAt: data.updated_at || null,
      },
      available: true,
    });
  } catch (err) {
    console.error('[onboarding/progress] GET unexpected', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = ProgressPatchSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });

    const supabase = await createClient();
    const { data: { user }, error: authErr } = await supabase.auth.getUser();
    if (authErr || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const patch = parsed.data;
    const row: Record<string, any> = { user_id: user.id, updated_at: new Date().toISOString() };
    if (patch.welcomeCompletedAt !== undefined) row.welcome_completed_at = patch.welcomeCompletedAt;
    if (patch.welcomeDismissedAt !== undefined) row.welcome_dismissed_at = patch.welcomeDismissedAt;
    if (patch.checklistDismissedAt !== undefined) row.checklist_dismissed_at = patch.checklistDismissedAt;
    if (patch.tours !== undefined) row.tours = patch.tours;
    if (patch.checklist !== undefined) row.checklist = patch.checklist;
    if (patch.lastTutorialKey !== undefined) row.last_tutorial_key = patch.lastTutorialKey;

    const { data, error } = await (supabase.from('user_onboarding_progress') as any)
      .upsert(row, { onConflict: 'user_id' })
      .select('*')
      .single();

    if (error) {
      if (isMissingTable(error)) return NextResponse.json({ saved: false, available: false });
      console.error('[onboarding/progress] PUT', error);
      return NextResponse.json({ error: 'Failed to save onboarding progress' }, { status: 500 });
    }

    return NextResponse.json({
      saved: true,
      available: true,
      progress: {
        welcomeCompletedAt: data.welcome_completed_at,
        welcomeDismissedAt: data.welcome_dismissed_at,
        checklistDismissedAt: data.checklist_dismissed_at,
        tours: data.tours || {},
        checklist: data.checklist || {},
        lastTutorialKey: data.last_tutorial_key || null,
        updatedAt: data.updated_at || null,
      },
    });
  } catch (err) {
    console.error('[onboarding/progress] PUT unexpected', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
