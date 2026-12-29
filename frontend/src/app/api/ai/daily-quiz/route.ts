import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';
import Groq from 'groq-sdk';
import { createClient } from '@/lib/supabase/server';
import { enforceHighCostLimit } from '@/lib/ratelimit';
import { getGeminiApiKeys } from '@/lib/ai/geminiKeys';
import {
  GEMINI_CANDIDATE_MODELS,
  GROQ_SMART_MODELS,
} from '../../../../../../shared/constants/aiModels';
import {
  buildDailyQuizPrompt,
  getTodayDateKey,
  parseDailyQuizPayload,
  type DailyQuiz,
} from '../../../../../../shared/lib/dailyQuiz';
import { CourseOutlineSchema } from '../../../../../../shared/lib/courseOutline';

export const dynamic = 'force-dynamic';
export const maxDuration = 45;

async function generateDailyQuiz(prompt: string): Promise<DailyQuiz | null> {
  const geminiKeys = getGeminiApiKeys();
  for (const apiKey of geminiKeys) {
    const genAI = new GoogleGenerativeAI(apiKey);
    for (const modelName of GEMINI_CANDIDATE_MODELS) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          generationConfig: {
            temperature: 0.25,
            responseMimeType: 'application/json',
          },
        });
        const result = await model.generateContent(prompt);
        const parsed = parseDailyQuizPayload(result.response.text());
        if (parsed) return parsed;
      } catch (err: any) {
        console.warn(`[DailyQuiz] Gemini ${modelName} fallback:`, err?.message?.slice(0, 120));
      }
    }
  }

  const groqKey = process.env.GROQ_API_KEY;
  if (groqKey) {
    const groq = new Groq({ apiKey: groqKey });
    for (const modelName of GROQ_SMART_MODELS) {
      try {
        const completion = await groq.chat.completions.create({
          model: modelName,
          temperature: 0.25,
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: prompt }],
        });
        const parsed = parseDailyQuizPayload(completion.choices?.[0]?.message?.content || '');
        if (parsed) return parsed;
      } catch (err: any) {
        console.warn(`[DailyQuiz] Groq ${modelName} fallback:`, err?.message?.slice(0, 120));
      }
    }
  }

  return null;
}

export async function POST(_req: NextRequest) {
  let releaseGuard: (() => void) | undefined;
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const limit = await enforceHighCostLimit(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: 'Too many daily quiz requests. Try again shortly.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } }
      );
    }
    releaseGuard = limit.release;

    // Load student's active courses, lectures, outlines, and weak quiz areas in parallel
    const [profileRes, coursesRes, lecturesRes, outlinesRes] = await Promise.all([
      supabase.from('profiles').select('year_of_study').eq('id', user.id).maybeSingle(),
      supabase
        .from('courses')
        .select('id, course_code, title, archived, is_archived')
        .eq('user_id', user.id)
        .limit(12),
      supabase
        .from('lectures')
        .select('title, course_id')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(12),
      supabase
        .from('course_outlines')
        .select('outline_data')
        .eq('user_id', user.id)
        .limit(6),
    ]);

    const activeCourses = ((coursesRes.data || []) as any[])
      .filter((c) => !c.archived && !c.is_archived)
      .map((c) => ({ courseCode: c.course_code || null, title: String(c.title || '') }));

    const outlineTopics: string[] = [];
    if (!outlinesRes.error && Array.isArray(outlinesRes.data)) {
      for (const row of outlinesRes.data as any[]) {
        const parsed = CourseOutlineSchema.safeParse(row?.outline_data);
        if (!parsed.success) continue;
        for (const wk of parsed.data.weeks.filter((w) => !w.isExamWeek).slice(0, 6)) {
          outlineTopics.push(
            `${parsed.data.courseCode || parsed.data.courseTitle} — ${wk.weekRangeLabel}: ${wk.title}${
              wk.topics.length ? ` (${wk.topics.slice(0, 3).join(', ')})` : ''
            }`
          );
        }
      }
    }

    const recentLectureTopics = ((lecturesRes.data || []) as any[])
      .map((l) => String(l.title || '').trim())
      .filter(Boolean)
      .slice(0, 8);

    const yearOfStudy = (profileRes.data as any)?.year_of_study;
    const academicLevel = yearOfStudy ? `Level ${Number(yearOfStudy) * 100}` : 'Undergraduate';

    const prompt = buildDailyQuizPrompt({
      courses: activeCourses,
      outlineTopics: outlineTopics.length > 0 ? outlineTopics : recentLectureTopics,
      weakTopics: recentLectureTopics.slice(0, 4),
      academicLevel,
    });

    const quiz = await generateDailyQuiz(prompt);
    if (!quiz) {
      return NextResponse.json(
        { error: 'Could not generate today’s Daily Quiz. Please try again.' },
        { status: 502 }
      );
    }

    return NextResponse.json({
      dateKey: getTodayDateKey(),
      quiz,
    });
  } catch (err: any) {
    console.error('[DailyQuiz] Route error:', err);
    return NextResponse.json(
      { error: 'Failed to generate Daily Quiz.' },
      { status: 500 }
    );
  } finally {
    releaseGuard?.();
  }
}
