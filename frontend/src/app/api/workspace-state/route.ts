import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

const ALLOWED_SCOPES = [
  'math_solver',
  'math_graph',
  'math_evaluator',
  'past_papers_filters',
  'courses_filters',
  'exam_areas_filters',
  'exam_areas_mastery',
  'youtube_filters',
] as const;

const ScopeSchema = z.enum(ALLOWED_SCOPES);

const PutWorkspaceSchema = z.object({
  scope: ScopeSchema,
  state: z.record(z.string(), z.unknown()),
  updatedAt: z.number().optional(),
});

function isMissingWorkspaceTable(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '');
  const msg = String((err as { message?: unknown }).message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes('user_workspace_state') &&
      (msg.includes('does not exist') || msg.includes('schema cache')))
  );
}

export async function GET(req: NextRequest) {
  try {
    const scopeParam = req.nextUrl.searchParams.get('scope');
    const parsedScope = ScopeSchema.safeParse(scopeParam);
    if (!parsedScope.success) {
      return NextResponse.json({ error: 'Invalid workspace scope' }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data, error } = await (supabase.from('user_workspace_state') as any)
      .select('state, updated_at')
      .eq('user_id', user.id)
      .eq('scope', parsedScope.data)
      .maybeSingle();

    if (error) {
      if (isMissingWorkspaceTable(error)) {
        return NextResponse.json({ state: null, updatedAt: null, available: false });
      }
      console.error('[WorkspaceState] GET error:', error);
      return NextResponse.json({ error: 'Failed to load workspace state' }, { status: 500 });
    }

    return NextResponse.json({
      state: data?.state ?? null,
      updatedAt: data?.updated_at ? Date.parse(data.updated_at) : null,
      available: true,
    });
  } catch (err) {
    console.error('[WorkspaceState] Unexpected GET error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = PutWorkspaceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid workspace payload' }, { status: 400 });
    }

    const serializedSize = JSON.stringify(parsed.data.state).length;
    if (serializedSize > 240_000) {
      return NextResponse.json({ error: 'Workspace state payload too large' }, { status: 413 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const nowIso = new Date().toISOString();
    const { error } = await (supabase.from('user_workspace_state') as any).upsert(
      {
        user_id: user.id,
        scope: parsed.data.scope,
        state: parsed.data.state,
        updated_at: nowIso,
      },
      { onConflict: 'user_id,scope' }
    );

    if (error) {
      if (isMissingWorkspaceTable(error)) {
        return NextResponse.json({ saved: false, available: false });
      }
      console.error('[WorkspaceState] PUT error:', error);
      return NextResponse.json({ error: 'Failed to save workspace state' }, { status: 500 });
    }

    return NextResponse.json({
      saved: true,
      available: true,
      updatedAt: Date.parse(nowIso),
    });
  } catch (err) {
    console.error('[WorkspaceState] Unexpected PUT error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
