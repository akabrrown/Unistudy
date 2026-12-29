import { z } from 'zod';

/**
 * Shared contract for Daily AI Quiz ("Quiz du jour") — 5 targeted MCQs per day
 * grounded in the student's active courses, imported course outlines, and weak areas.
 */

export const DailyQuizQuestionSchema = z.object({
  courseCode: z.string().max(40).nullable().default(null),
  topic: z.string().min(2).max(120),
  question: z.string().min(6).max(500),
  options: z.array(z.string().min(1).max(260)).length(4),
  correctIndex: z.number().int().min(0).max(3),
  explanation: z.string().min(4).max(400),
});

export const DailyQuizSchema = z.object({
  focusSummary: z.string().min(3).max(200),
  questions: z.array(DailyQuizQuestionSchema).min(3).max(7),
});

export type DailyQuizQuestion = z.infer<typeof DailyQuizQuestionSchema>;
export type DailyQuiz = z.infer<typeof DailyQuizSchema>;

export interface DailyQuizPromptInput {
  courses: Array<{ courseCode?: string | null; title: string }>;
  outlineTopics: string[];
  weakTopics: string[];
  academicLevel?: string | null;
}

export function getTodayDateKey(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildDailyQuizPrompt(input: DailyQuizPromptInput): string {
  const coursesLine =
    input.courses.length > 0
      ? input.courses
          .slice(0, 8)
          .map((c) => [c.courseCode, c.title].filter(Boolean).join(' — '))
          .join('; ')
      : 'General University Study Skills & Analytical Reasoning';

  const outlineBlock =
    input.outlineTopics.length > 0
      ? `SYLLABUS / ACTIVE COURSE TOPICS:\n${input.outlineTopics
          .slice(0, 14)
          .map((t) => `- ${t}`)
          .join('\n')}`
      : '';

  const weakBlock =
    input.weakTopics.length > 0
      ? `PRIORITY WEAK AREAS TO REINFORCE:\n${input.weakTopics
          .slice(0, 6)
          .map((t) => `- ${t}`)
          .join('\n')}`
      : '';

  return [
    'You are an expert university examiner generating a sharp 5-question Daily Recall Quiz (Quiz du jour).',
    input.academicLevel ? `STUDENT LEVEL: ${input.academicLevel}` : '',
    `ENROLLED COURSES: ${coursesLine}`,
    outlineBlock,
    weakBlock,
    '',
    'RULES:',
    '1. Generate exactly 5 high-yield, non-trivial multiple-choice questions across the student courses and priority weak areas above.',
    '2. Every question must have exactly 4 distinct options, a valid correctIndex (0-3), and a crisp 1-2 sentence explanation.',
    '3. Keep each question concise so the entire 5-question quiz takes 2-3 minutes to complete.',
    '4. Tag each question with the matching courseCode (or null) and short topic label.',
    '',
    'Return ONLY valid JSON (no markdown fences, no commentary):',
    JSON.stringify({
      focusSummary: 'Short label of today’s 1-2 focus courses/topics',
      questions: [
        {
          courseCode: 'BGEC 107',
          topic: 'Control Flow',
          question: 'Clear exam-style question?',
          options: ['Option A', 'Option B', 'Option C', 'Option D'],
          correctIndex: 0,
          explanation: 'Concise reason why Option A is right.',
        },
      ],
    }),
  ]
    .filter(Boolean)
    .join('\n');
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(unfenced.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function parseDailyQuizPayload(raw: string): DailyQuiz | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  if (Array.isArray(obj.questions)) {
    obj.questions = obj.questions
      .slice(0, 5)
      .map((q: any) => {
        if (!q || typeof q !== 'object') return null;
        const opts = Array.isArray(q.options)
          ? q.options.map((o: unknown) => String(o || '').trim()).filter(Boolean).slice(0, 4)
          : [];
        if (opts.length !== 4) return null;
        const idx = Number(q.correctIndex);
        return {
          courseCode: typeof q.courseCode === 'string' && q.courseCode.trim() ? q.courseCode.trim().slice(0, 40) : null,
          topic: String(q.topic || 'Core Concept').trim().slice(0, 120),
          question: String(q.question || '').trim().slice(0, 500),
          options: opts,
          correctIndex: Number.isInteger(idx) && idx >= 0 && idx <= 3 ? idx : 0,
          explanation: String(q.explanation || 'Review this concept in your course notes.').trim().slice(0, 400),
        };
      })
      .filter(Boolean);
  }

  const validated = DailyQuizSchema.safeParse(obj);
  if (!validated.success) return null;
  return validated.data;
}
