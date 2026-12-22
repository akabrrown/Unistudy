import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function GET() {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authErr } = await supabase.auth.getUser();
    if (authErr || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const [coursesRes, lecturesRes, quizRes, eventsRes, messagesRes, paperAttemptsRes] = await Promise.all([
      supabase.from('courses').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      supabase.from('lectures').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      supabase.from('quiz_attempts').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      supabase.from('calendar_events').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      supabase.from('slide_chats').select('id', { count: 'exact', head: true }).eq('user_id', user.id).limit(1),
      supabase.from('past_paper_attempts').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
    ]);

    // slide_chats may not exist in all schemas; ignore errors
    const askedTutor = (messagesRes.count || 0) > 0;
    const practicedPaper = ((quizRes.count || 0) > 0) || ((paperAttemptsRes.count || 0) > 0);

    return NextResponse.json({
      checks: {
        create_course: (coursesRes.count || 0) > 0,
        upload_slides: (lecturesRes.count || 0) > 0,
        ask_tutor: askedTutor,
        practice_past_paper: practicedPaper,
        plan_schedule: (eventsRes.count || 0) > 0,
      },
      counts: {
        courses: coursesRes.count || 0,
        lectures: lecturesRes.count || 0,
        quizAttempts: quizRes.count || 0,
        calendarEvents: eventsRes.count || 0,
      }
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Failed to load onboarding status' }, { status: 500 });
  }
}
