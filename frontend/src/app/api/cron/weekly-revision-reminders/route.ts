import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { isAuthorizedCron } from '@/lib/security/cronAuth';
import {
  buildWeeklyRevisionDigest,
  shouldSendWeeklyDigest,
  type UpcomingExamItem,
  type WeakCourseItem,
} from '../../../../../../shared/lib/weeklyDigest';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    return NextResponse.json({ error: 'Server not configured' }, { status: 503 });
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const resendKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL || 'UniStudy AI <reminders@unistudy.app>';
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://unistudy.app';
  const resend = resendKey ? new Resend(resendKey) : null;

  const now = new Date();
  const nowIso = now.toISOString();
  const in14DaysIso = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();

  try {
    const [profilesRes, flashcardsRes, eventsRes, coursesRes, quizzesRes] = await Promise.all([
      supabase.from('profiles').select('id, email, full_name').not('email', 'is', null).limit(200),
      supabase.from('flashcards').select('user_id').lte('next_review', nowIso).limit(5000),
      supabase
        .from('calendar_events')
        .select('user_id, title, start_time, course_id')
        .gte('start_time', nowIso)
        .lte('start_time', in14DaysIso)
        .limit(1000),
      supabase.from('courses').select('id, user_id, course_code, title').limit(2000),
      supabase
        .from('quiz_attempts')
        .select('user_id, course_id, score, total_questions')
        .order('created_at', { ascending: false })
        .limit(2000),
    ]);

    const profiles = (profilesRes.data || []) as Array<{
      id: string;
      email: string | null;
      full_name: string | null;
    }>;

    // Group due flashcards by user
    const dueByUser = new Map<string, number>();
    for (const f of (flashcardsRes.data || []) as Array<{ user_id: string }>) {
      dueByUser.set(f.user_id, (dueByUser.get(f.user_id) || 0) + 1);
    }

    // Index courses by id
    const courseById = new Map<string, { course_code: string | null; title: string }>();
    for (const c of (coursesRes.data || []) as Array<{
      id: string;
      course_code: string | null;
      title: string;
    }>) {
      courseById.set(c.id, { course_code: c.course_code, title: c.title });
    }

    // Group upcoming exams by user
    const examsByUser = new Map<string, UpcomingExamItem[]>();
    for (const ev of (eventsRes.data || []) as Array<{
      user_id: string;
      title: string;
      start_time: string;
      course_id: string | null;
    }>) {
      const daysUntil = Math.max(
        0,
        Math.ceil((new Date(ev.start_time).getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
      );
      const course = ev.course_id ? courseById.get(ev.course_id) : undefined;
      const list = examsByUser.get(ev.user_id) || [];
      list.push({
        title: ev.title,
        courseCode: course?.course_code || null,
        daysUntil,
      });
      examsByUser.set(ev.user_id, list);
    }

    // Compute weak courses (< 65% avg) per user
    const scoreAgg = new Map<string, { sumPct: number; count: number; userId: string; courseId: string }>();
    for (const q of (quizzesRes.data || []) as Array<{
      user_id: string;
      course_id: string | null;
      score: number | null;
      total_questions: number | null;
    }>) {
      if (!q.course_id || !q.total_questions || q.total_questions <= 0) continue;
      const pct = (Number(q.score || 0) / Number(q.total_questions)) * 100;
      const key = `${q.user_id}:${q.course_id}`;
      const existing = scoreAgg.get(key) || {
        sumPct: 0,
        count: 0,
        userId: q.user_id,
        courseId: q.course_id,
      };
      existing.sumPct += pct;
      existing.count += 1;
      scoreAgg.set(key, existing);
    }

    const weakByUser = new Map<string, WeakCourseItem[]>();
    for (const agg of scoreAgg.values()) {
      const avg = agg.sumPct / agg.count;
      if (avg >= 65) continue;
      const course = courseById.get(agg.courseId);
      if (!course) continue;
      const list = weakByUser.get(agg.userId) || [];
      list.push({
        courseCode: course.course_code,
        title: course.title,
        avgScore: avg,
      });
      weakByUser.set(agg.userId, list);
    }

    let eligibleCount = 0;
    let sentCount = 0;
    let skippedNoProvider = 0;

    for (const profile of profiles) {
      if (!profile.email) continue;
      const dueFlashcards = dueByUser.get(profile.id) || 0;
      const upcomingExams = (examsByUser.get(profile.id) || []).sort(
        (a, b) => a.daysUntil - b.daysUntil
      );
      const weakCourses = (weakByUser.get(profile.id) || []).sort(
        (a, b) => a.avgScore - b.avgScore
      );

      if (!shouldSendWeeklyDigest({ dueFlashcards, upcomingExams, weakCourses })) {
        continue;
      }

      eligibleCount++;
      if (!resend) {
        skippedNoProvider++;
        continue;
      }

      const digest = buildWeeklyRevisionDigest({
        studentName: profile.full_name,
        appUrl,
        dueFlashcards,
        upcomingExams,
        weakCourses,
      });

      const sendRes = await resend.emails.send({
        from: fromEmail,
        to: profile.email,
        subject: digest.subject,
        html: digest.html,
        text: digest.text,
      });

      if (!sendRes.error) sentCount++;
    }

    return NextResponse.json({
      success: true,
      eligibleCount,
      sentCount,
      dryRun: !resend,
      skippedNoProvider,
    });
  } catch (err: any) {
    console.error('[cron/weekly-revision-reminders] error:', err);
    return NextResponse.json(
      { error: 'Failed to send weekly revision reminders' },
      { status: 500 }
    );
  }
}
