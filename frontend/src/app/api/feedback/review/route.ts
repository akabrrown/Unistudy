import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

const ReviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  message: z.string().trim().max(1000).optional().default(''),
  page: z.string().trim().max(300).optional().default(''),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const parsed = ReviewSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Invalid review' }, { status: 400 });
    }

    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    // Best-effort persistence. If the table doesn't exist yet in an environment,
    // still return success so the UX is non-blocking and client has local fallback.
    try {
      const { error } = await supabase.from('product_reviews').insert({
        user_id: user?.id || null,
        rating: parsed.data.rating,
        message: parsed.data.message || null,
        page: parsed.data.page || null,
        source: 'in_app_prompt',
      } as any);
      if (error) {
        // Don't fail user-facing flow on optional telemetry/review storage.
        console.warn('[feedback/review] insert skipped:', error.message);
      }
    } catch (e: any) {
      console.warn('[feedback/review] insert skipped:', e?.message || e);
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to submit review' }, { status: 500 });
  }
}
