import { NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/security/adminGuard';
import { getAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

let elevenCache: { at: number; data: any } | null = null;

/**
 * ElevenLabs character balance (subscription endpoint). Requires the
 * `user_read` permission on the API key — a TTS-only key returns
 * `unauthorized`, which we surface as actionable setup guidance rather
 * than an error. Cached for 60s so refreshes don't hammer the API.
 */
async function fetchElevenLabsBalance() {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return { configured: false };
  const now = Date.now();
  if (elevenCache && now - elevenCache.at < 60_000) return elevenCache.data;
  let data: any;
  try {
    const res = await fetch('https://api.elevenlabs.io/v1/user/subscription', {
      headers: { 'xi-api-key': key },
      signal: AbortSignal.timeout(15000),
      cache: 'no-store',
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      const code = j?.detail?.code || 'upstream_error';
      data = {
        configured: true,
        readable: false,
        status: res.status,
        error: code,
        hint: code === 'unauthorized'
          ? 'This key lacks the user_read permission. In ElevenLabs: Developers → API Keys → Edit this key → User: Access.'
          : undefined,
      };
    } else {
      const used = Number(j?.character_count ?? 0);
      const limit = Number(j?.character_limit ?? 0);
      data = {
        configured: true,
        readable: true,
        tier: j?.tier || null,
        status: j?.status || null,
        charactersUsed: used,
        charactersLimit: limit,
        charactersRemaining: Math.max(0, limit - used),
        resetAtUnix: j?.next_character_reset_unix || null,
      };
    }
  } catch {
    data = { configured: true, readable: false, error: 'network_error' };
  }
  elevenCache = { at: now, data };
  return data;
}

/**
 * UniLecture Live admin overview: usage stats + recent sessions/checkpoints.
 * Tables come from supabase/migrations/20261224_live_lecture.sql — until that
 * migration is applied this returns deployed:false with zeroed stats so the
 * admin page can show setup guidance instead of erroring.
 */
export async function GET() {
  const { error } = await requireAdminApi();
  if (error) return error;

  const supabase = getAdminClient() as any;
  const voiceConfiguredWeb = Boolean(process.env.ELEVENLABS_API_KEY);

  const emptyStats = {
    sessionsTotal: 0,
    sessionsToday: 0,
    lecturesCompleted: 0,
    slidesNarrated: 0,
    checkpointsTotal: 0,
    checkpointsPassed: 0,
    passRate: 0,
  };

  try {
    const { count: sessionsTotal, error: sessionsError } = await supabase
      .from('live_lecture_sessions')
      .select('*', { count: 'exact', head: true });

    if (sessionsError) {
      return NextResponse.json({
        deployed: false,
        voiceConfiguredWeb,
        elevenlabs: await fetchElevenLabsBalance(),
        stats: emptyStats,
        sessions: [],
        checkpoints: [],
      });
    }

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [todayRes, finishedRes, checkpointsTotalRes, checkpointsPassedRes, slidesRes] = await Promise.all([
      supabase.from('live_lecture_sessions').select('*', { count: 'exact', head: true }).gte('created_at', startOfToday.toISOString()),
      supabase.from('live_lecture_sessions').select('*', { count: 'exact', head: true }).eq('finished', true),
      supabase.from('live_checkpoint_attempts').select('*', { count: 'exact', head: true }),
      supabase.from('live_checkpoint_attempts').select('*', { count: 'exact', head: true }).eq('passed', true),
      supabase.from('live_lecture_sessions').select('completed_slides').limit(1000),
    ]);

    const slidesNarrated = ((slidesRes.data as any[]) || []).reduce(
      (sum, row) => sum + Number(row?.completed_slides || 0),
      0
    );
    const checkpointsTotal = checkpointsTotalRes.count ?? 0;
    const checkpointsPassed = checkpointsPassedRes.count ?? 0;

    const { data: sessionRows } = await supabase
      .from('live_lecture_sessions')
      .select('id, user_id, lecture_id, slide_number, completed_slides, duration_seconds, finished, created_at')
      .order('created_at', { ascending: false })
      .limit(20);

    const { data: checkpointRows } = await supabase
      .from('live_checkpoint_attempts')
      .select('id, user_id, lecture_id, slide_number, question, user_answer, passed, created_at')
      .order('created_at', { ascending: false })
      .limit(20);

    const userIds = Array.from(new Set([
      ...((sessionRows as any[]) || []).map((r) => r.user_id),
      ...((checkpointRows as any[]) || []).map((r) => r.user_id),
    ].filter(Boolean)));
    const lectureIds = Array.from(new Set([
      ...((sessionRows as any[]) || []).map((r) => r.lecture_id),
      ...((checkpointRows as any[]) || []).map((r) => r.lecture_id),
    ].filter(Boolean)));

    const [profilesRes, lecturesRes] = await Promise.all([
      userIds.length
        ? supabase.from('profiles').select('id, full_name').in('id', userIds)
        : Promise.resolve({ data: [] }),
      lectureIds.length
        ? supabase.from('lectures').select('id, title').in('id', lectureIds)
        : Promise.resolve({ data: [] }),
    ]);

    const profileById = new Map<string, any>(((profilesRes.data as any[]) || []).map((p) => [p.id, p]));
    const lectureById = new Map<string, any>(((lecturesRes.data as any[]) || []).map((l) => [l.id, l]));
    const studentLabel = (userId: string | null) => {
      const p = userId ? profileById.get(userId) : null;
      return p?.full_name || 'Student';
    };

    return NextResponse.json({
      deployed: true,
      voiceConfiguredWeb,
      elevenlabs: await fetchElevenLabsBalance(),
      stats: {
        sessionsTotal: sessionsTotal ?? 0,
        sessionsToday: todayRes.count ?? 0,
        lecturesCompleted: finishedRes.count ?? 0,
        slidesNarrated,
        checkpointsTotal,
        checkpointsPassed,
        passRate: checkpointsTotal > 0 ? Math.round((checkpointsPassed / checkpointsTotal) * 100) : 0,
      },
      sessions: ((sessionRows as any[]) || []).map((r) => ({
        id: r.id,
        student: studentLabel(r.user_id),
        lectureTitle: lectureById.get(r.lecture_id)?.title || 'Lecture',
        slideNumber: r.slide_number,
        completedSlides: r.completed_slides,
        durationSeconds: r.duration_seconds,
        finished: r.finished,
        createdAt: r.created_at,
      })),
      checkpoints: ((checkpointRows as any[]) || []).map((r) => ({
        id: r.id,
        student: studentLabel(r.user_id),
        lectureTitle: lectureById.get(r.lecture_id)?.title || 'Lecture',
        slideNumber: r.slide_number,
        question: r.question,
        userAnswer: r.user_answer,
        passed: r.passed,
        createdAt: r.created_at,
      })),
    });
  } catch (err: any) {
    console.error('[admin live-lecture] error:', err);
    return NextResponse.json(
      { error: 'Failed to load UniLecture Live stats', details: err?.message },
      { status: 500 }
    );
  }
}
