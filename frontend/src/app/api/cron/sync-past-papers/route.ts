import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  getPaperSource,
  isKlokIngestEnabled,
  syncAllBankPapers,
  syncCoursePapersFromKlokWithLock,
} from '@/lib/past-papers/ingestion';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // Keep within serverless budget; sync is capped/single-flight.

export async function GET(req: NextRequest) {
  return handleSync(req);
}

export async function POST(req: NextRequest) {
  return handleSync(req);
}

async function handleSync(req: NextRequest) {
  const started = Date.now();
  try {
    // 1. Authorize: either via Vercel Cron Secret or Admin User Session
    const authHeader = req.headers.get('authorization');
    const cronSecret = process.env.CRON_SECRET;
    const isCronAuthorized =
      Boolean(cronSecret) && authHeader === `Bearer ${cronSecret}`;

    let isAdminAuthorized = false;
    let actor = 'cron';
    if (!isCronAuthorized) {
      try {
        const supabase = await createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user) {
          const { data: profile } = await supabase
            .from('profiles')
            .select('role')
            .eq('id', user.id)
            .single();
          if (profile?.role === 'admin') {
            isAdminAuthorized = true;
            actor = `admin:${user.id}`;
          }
        }
      } catch {
        // Not admin session
      }
    }

    if (!isCronAuthorized && !isAdminAuthorized) {
      return NextResponse.json(
        { error: 'Unauthorized: CRON_SECRET or Admin role required' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const specificCourseCode = (searchParams.get('courseCode') || '').trim();
    const force = searchParams.get('force') === 'true';

    if (!isKlokIngestEnabled()) {
      const source = process.env.PAST_PAPER_SOURCE === 'upsa' ? 'UPSA archive (UPSA_MOODLE_USERNAME/PASSWORD)' : 'KLOK (KLOK_API_KEY)';
      return NextResponse.json(
        {
          success: false,
          source: getPaperSource(),
          error: 'paper_source_credentials_missing',
          message: `The past-paper source is not configured: ${source} is missing from the server environment.`,
        },
        { status: 503 }
      );
    }

    // 2. Perform Bank Sync (single-flight lock prevents overlapping runs).
    if (specificCourseCode) {
      const out = await syncCoursePapersFromKlokWithLock(specificCourseCode, {
        force,
        owner: actor,
      });

      if (out.locked) {
        return NextResponse.json({
          success: false,
          source: getPaperSource(),
          mode: 'single-course',
          courseCode: specificCourseCode.toUpperCase(),
          error: 'sync_in_progress',
          lockOwner: out.lockOwner || null,
          lockUntil: out.lockUntil || null,
          timestamp: new Date().toISOString(),
          durationMs: out.durationMs,
        }, { status: 409 });
      }

      const result = out.result!;
      return NextResponse.json({
        success: true,
        source: getPaperSource(),
        mode: 'single-course',
        courseCode: specificCourseCode.toUpperCase(),
        ...result,
        timestamp: new Date().toISOString(),
        durationMs: out.durationMs,
      });
    }

    const maxCodes = Math.max(1, Math.min(Number(searchParams.get('maxCodes') || '3') || 3, 10));
    const includeCoreCodes = searchParams.get('includeCoreCodes') === 'true';
    const summary = await syncAllBankPapers({ maxCodes, includeCoreCodes, force, owner: actor });

    if (summary.locked) {
      return NextResponse.json({
        success: false,
        source: getPaperSource(),
        mode: 'all-courses',
        error: 'sync_in_progress',
        lockOwner: summary.lockOwner || null,
        lockUntil: summary.lockUntil || null,
        timestamp: new Date().toISOString(),
        durationMs: summary.durationMs,
      }, { status: 409 });
    }

    return NextResponse.json({
      success: true,
      source: getPaperSource(),
      mode: 'all-courses',
      ...summary,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('[API /api/cron/sync-past-papers] Error:', err);
    return NextResponse.json(
      { error: 'Internal Server Error', message: err?.message || 'Unknown error', durationMs: Date.now() - started },
      { status: 500 }
    );
  }
}
