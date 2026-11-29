import { NextResponse } from 'next/server';
import { generateFullLectureExplanation } from '@/app/actions/explain';
import { getPublicSupabaseClient } from '@/lib/supabase/anon';
import { enforceHighCostLimit } from '@/lib/ratelimit';

export async function POST(request: Request) {
  let releaseGuard: (() => void) | undefined;
  try {
    const authHeader = request.headers.get('Authorization');
    const token = authHeader?.split('Bearer ')[1];

    let user;
    let authErr = null;
    if (token) {
      const supabase = getPublicSupabaseClient();
      const { data, error } = await supabase.auth.getUser(token);
      user = data?.user;
      authErr = error;
    } else {
      const { createClient } = await import('@/lib/supabase/server');
      const supabaseServer = await createClient();
      const { data, error } = await supabaseServer.auth.getUser();
      user = data?.user;
      authErr = error;
    }

    if (!user) {
      return NextResponse.json({ error: `Unauthorized: ${authErr?.message || 'No user found'}` }, { status: 401 });
    }

    const limit = await enforceHighCostLimit(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: 'Too many explanation requests. Please wait a moment and try again.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } }
      );
    }
    releaseGuard = limit.release;

    // Deduct 1 credit for lecture overview
    const { deductUserCredits } = await import('@/lib/ai/quota');
    const creditCheck = await deductUserCredits(user.id, 'lecture_overview', 'gemini', 1);
    if (!creditCheck.allowed) {
      return NextResponse.json(
        {
          error: creditCheck.error || 'You have exhausted your AI Credits (0 remaining). Please top up in Billing to continue.',
          code: 'INSUFFICIENT_CREDITS',
          remainingCredits: creditCheck.remainingCredits,
        },
        { status: 402 }
      );
    }

    const { lectureTitle, courseContext, slidesContent, level, mode } = await request.json();

    const result = await generateFullLectureExplanation(
      lectureTitle || 'Lecture Slides',
      courseContext || 'University Course',
      slidesContent || '',
      level || 'Med',
      mode || 'standard'
    );

    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: 500 });
    }

    return NextResponse.json({
      explanation: result.explanation,
      remainingCredits: creditCheck.remainingCredits,
    });
  } catch (error: any) {
    console.error('API /explain-deck error:', error);
    return NextResponse.json({ error: 'Failed to generate general lecture explanation' }, { status: 500 });
  } finally {
    releaseGuard?.();
  }
}
