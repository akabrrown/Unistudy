import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAuth } from '@/lib/security/adminGuard';

export async function GET(req: NextRequest) {
  const { error, userId } = await requireAuth();
  if (error || !userId) {
    return error || NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const startOfYear = new Date(new Date().getFullYear(), 0, 1).toISOString();
  const supabase = await createClient();

  const byDate: Record<string, number> = {};

  const recordScore = (isoDateStr?: string | null, points: number = 10) => {
    if (!isoDateStr) return;
    try {
      const dateKey = new Date(isoDateStr).toISOString().split('T')[0];
      if (dateKey) {
        byDate[dateKey] = (byDate[dateKey] || 0) + points;
      }
    } catch (_err) {
      // Ignore malformed timestamp
    }
  };

  try {
    // 1. Fetch study sessions (support both legacy and current schema shapes)
    let sessions: any[] = [];
    const sessionSelects = [
      'created_at,start_time,started_at,session_date,duration_minutes,duration_secs,duration',
      'created_at,start_time,duration_minutes',
      'created_at,session_date,duration_secs',
    ];
    for (const sel of sessionSelects) {
      const { data, error } = await supabase
        .from('study_sessions')
        .select(sel)
        .eq('user_id', userId)
        .gte('created_at', startOfYear)
        .limit(1000);
      if (!error) { sessions = (data as any[]) || []; break; }
    }

    (sessions || []).forEach((s: any) => {
      const timestamp = s.created_at || s.start_time || s.started_at || s.session_date;
      const durationMinutes = Number(
        s.duration_minutes ??
        (s.duration_secs != null ? Number(s.duration_secs) / 60 : null) ??
        (s.duration != null ? Number(s.duration) / 60 : 0)
      );
      // 10 base points per active day plus 1 point per minute of study
      const points = 10 + Math.max(0, Math.round(durationMinutes || 25));
      recordScore(timestamp, points);
    });
  } catch (_e) {
    // Graceful fallback
  }

  try {
    // 2. Fetch quiz attempts
    const { data: quizzes } = await supabase
      .from('quiz_attempts')
      .select('completed_at, score')
      .eq('user_id', userId)
      .gte('completed_at', startOfYear);

    (quizzes || []).forEach((q: any) => {
      recordScore(q.completed_at, 25);
    });
  } catch (_e) {
    // Graceful fallback
  }

  try {
    // 3. Fetch confidence ratings / slide interactions
    const { data: ratings } = await supabase
      .from('confidence_ratings')
      .select('rated_at')
      .eq('user_id', userId)
      .gte('rated_at', startOfYear);

    (ratings || []).forEach((r: any) => {
      recordScore(r.rated_at, 5);
    });
  } catch (_e) {
    // Graceful fallback
  }

  return NextResponse.json(byDate);
}
