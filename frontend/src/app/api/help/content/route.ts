import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

const FALLBACK_ARTICLES = [
  { id:'fb-getting-started', slug:'getting-started', category:'Getting Started', title:'Getting started with UniStudy', body:'1. Create or open a course from Courses & Slides.\n2. Upload lecture slides/PDFs so answers are grounded in your materials.\n3. Use Study Tutor to ask questions.\n4. Practice with Past Exam Papers.\n5. Plan deadlines in Timetable & Calendar.', role:'student', sort_order:10 },
  { id:'fb-courses', slug:'courses-and-slides', category:'Modules', title:'Courses & Slides', body:'Create one course per class. Open a course to view lecture decks. Upload slides/PDFs from the course area. Clicking a course card opens the slides view.', role:'student', sort_order:20 },
  { id:'fb-tutor', slug:'study-tutor', category:'Modules', title:'Study Tutor (AI)', body:'Ask specific questions about your uploaded slides. Mention the course/topic and ask follow-up questions for deeper understanding.', role:'student', sort_order:30 },
  { id:'fb-papers', slug:'past-papers', category:'Modules', title:'Past Exam Papers', body:'Browse and open past papers by course/code. Practice questions and use results to find weak topics.', role:'student', sort_order:40 },
  { id:'fb-calendar', slug:'calendar', category:'Modules', title:'Timetable & Calendar', body:'Add exams, assignments, and study sessions. Use calendar/timetable views to stay on track.', role:'student', sort_order:50 },
  { id:'fb-troubleshooting', slug:'troubleshooting', category:'Troubleshooting', title:'Common issues', body:'If content is missing, refresh after deployment, confirm you are logged into the right account, and check your connection. If a form fails, your entries should remain so you can retry.', role:'student', sort_order:70 },
];

const FALLBACK_CHECKLIST = [
  { item_key:'create_course', role:'student', title:'Create your first course', description:'Add a course so your slides and study tools are organized.', href:'/dashboard/courses?action=new', sort_order:10 },
  { item_key:'upload_slides', role:'student', title:'Upload lecture slides', description:'Upload a PDF/PPT so UniStudy can ground explanations in your material.', href:'/dashboard/courses', sort_order:20 },
  { item_key:'ask_tutor', role:'student', title:'Ask the Study Tutor a question', description:'Try asking for an explanation of a topic from your course.', href:'/dashboard/chat', sort_order:30 },
  { item_key:'practice_past_paper', role:'student', title:'Practice a past paper', description:'Open a past paper and test your understanding.', href:'/dashboard/past-papers', sort_order:40 },
  { item_key:'plan_schedule', role:'student', title:'Add a study or exam date', description:'Use the calendar to plan your next study session.', href:'/dashboard/calendar?action=add', sort_order:50 },
];

export async function GET() {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { data: profile } = await supabase.from('profiles').select('role, full_name, username').eq('id', user.id).maybeSingle();
    const role = (profile as any)?.role === 'admin' ? 'admin' : 'student';

    let articles = FALLBACK_ARTICLES;
    let checklist = FALLBACK_CHECKLIST;
    let source = 'fallback';

    try {
      const { data: articleRows, error } = await (supabase.from('help_articles') as any)
        .select('id, slug, category, title, body, role, sort_order')
        .eq('published', true)
        .order('sort_order', { ascending: true });
      if (!error && Array.isArray(articleRows) && articleRows.length > 0) {
        articles = articleRows.filter((a: any) => a.role === 'all' || a.role === role || (role === 'admin' && a.role === 'student'));
        source = 'database';
      }
    } catch {}

    try {
      const { data: checklistRows, error } = await (supabase.from('onboarding_checklist_items') as any)
        .select('item_key, role, title, description, href, sort_order')
        .eq('enabled', true)
        .order('sort_order', { ascending: true });
      if (!error && Array.isArray(checklistRows) && checklistRows.length > 0) {
        checklist = checklistRows.filter((i: any) => i.role === 'all' || i.role === role || (role === 'admin' && i.role === 'student'));
        source = 'database';
      }
    } catch {}

    return NextResponse.json({
      role,
      user: { id: user.id, name: (profile as any)?.full_name || (profile as any)?.username || null },
      articles,
      checklist,
      source,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Failed to load help content' }, { status: 500 });
  }
}
