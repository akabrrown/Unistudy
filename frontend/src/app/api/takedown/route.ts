import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getAdminClient } from '@/lib/supabase/admin';
import { checkRateLimit } from '@/lib/security/rateLimiter';
import { TakedownRequestSchema } from '../../../../../shared/lib/compliance';

function extractClientIp(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  const realIp = req.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  return 'unknown_client';
}

export async function POST(req: NextRequest) {
  try {
    const ip = extractClientIp(req);
    const rate = await checkRateLimit(`takedown:${ip}`, { limit: 10, windowSeconds: 60 * 60 });
    if (!rate.success) {
      return NextResponse.json(
        { error: 'Too many takedown notices submitted from this network. Please wait before retrying.' },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const parsed = TakedownRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Please complete all required takedown fields.' },
        { status: 400 }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));

    const admin = getAdminClient() as any;
    const payload = parsed.data;

    const { error: insertErr } = await admin.from('copyright_takedown_reports').insert({
      submitted_by: user?.id || null,
      reporter_name: payload.reporterName,
      reporter_email: payload.reporterEmail.toLowerCase(),
      reporter_role: payload.reporterRole,
      target_url_or_title: payload.targetUrlOrTitle,
      course_code: payload.courseCode || null,
      reason: payload.reason,
      details: payload.details,
      good_faith_confirmed: true,
      status: 'open',
    });

    if (insertErr) {
      // Defensive fallback if copyright_takedown_reports migration has not yet been applied
      console.warn('[Takedown API] Falling back to contact_submissions:', insertErr.message);
      await admin.from('contact_submissions').insert({
        name: payload.reporterName,
        email: payload.reporterEmail.toLowerCase(),
        subject: `[TAKEDOWN:${payload.reason.toUpperCase()}] ${payload.targetUrlOrTitle}`,
        message: `Role: ${payload.reporterRole}\nCourse: ${payload.courseCode || 'N/A'}\n\n${payload.details}`,
        status: 'unread',
      });
    }

    return NextResponse.json({
      success: true,
      message:
        'Your copyright / restricted-material takedown notice has been logged for priority review.',
    });
  } catch (err: any) {
    console.error('[Takedown API] Unexpected error:', err);
    return NextResponse.json(
      { error: 'Failed to submit takedown notice. Please email legal or unistudy.ai@gmail.com.' },
      { status: 500 }
    );
  }
}
