import { z } from 'zod';

/**
 * Shared contract for 1-Click "Snap -> Full Study Pack" (Revision Sheet +
 * Flashcards + Interactive Quiz) generated from scanned notes or a lesson topic.
 */

export const StudyPackFlashcardSchema = z.object({
  front: z.string().min(3).max(400),
  back: z.string().min(3).max(800),
});

export const StudyPackQuizQuestionSchema = z.object({
  question: z.string().min(5).max(500),
  options: z.array(z.string().min(1).max(260)).length(4),
  correctIndex: z.number().int().min(0).max(3),
  explanation: z.string().min(3).max(500),
});

export const StudyPackSchema = z.object({
  title: z.string().min(2).max(160),
  revisionSummary: z.string().min(20).max(8000),
  keyTakeaways: z.array(z.string().min(3).max(300)).min(1).max(10),
  flashcards: z.array(StudyPackFlashcardSchema).min(1).max(15),
  quiz: z.array(StudyPackQuizQuestionSchema).min(1).max(10),
});

export type StudyPackFlashcard = z.infer<typeof StudyPackFlashcardSchema>;
export type StudyPackQuizQuestion = z.infer<typeof StudyPackQuizQuestionSchema>;
export type StudyPack = z.infer<typeof StudyPackSchema>;

export interface StudyPackPromptInput {
  sourceMode: 'notes' | 'topic';
  notesText?: string;
  topicTitle?: string;
  courseHint?: string | null;
}

export function buildStudyPackPrompt(input: StudyPackPromptInput): string {
  const sourceBlock =
    input.sourceMode === 'notes'
      ? `SOURCE STUDENT NOTES (ground all facts, definitions, and formulas strictly in these notes):\n${String(
          input.notesText || ''
        ).slice(0, 14000)}`
      : `LESSON TOPIC REQUESTED BY STUDENT:\n${String(input.topicTitle || '').slice(0, 400)}`;

  return [
    'You are an expert university tutor creating a complete, exam-ready Study Pack.',
    input.courseHint ? `COURSE CONTEXT: ${input.courseHint}` : '',
    sourceBlock,
    '',
    'REQUIREMENTS:',
    '1. revisionSummary: Concise, structured Markdown revision sheet (use ## headings, bullet points, and $...$ / $$...$$ for math — never \\(...\\) or \\[...\\]).',
    '2. keyTakeaways: 4-6 crisp, high-yield exam takeaways.',
    '3. flashcards: 8 distinct active-recall flashcards (front = sharp question/concept, back = clear concise answer). No duplicate fronts.',
    '4. quiz: 5 university-level multiple-choice questions, each with exactly 4 distinct options, a valid correctIndex (0-3), and a 1-2 sentence explanation.',
    '5. When SOURCE STUDENT NOTES are provided, stay strictly grounded in them and do not fabricate unrelated syllabus material.',
    '',
    'Return ONLY valid JSON (no markdown fences, no commentary) matching this exact shape:',
    JSON.stringify({
      title: 'Clear concise lesson title',
      revisionSummary: '## Core Concepts\n...',
      keyTakeaways: ['Takeaway 1', 'Takeaway 2'],
      flashcards: [{ front: 'Question or term', back: 'Concise answer' }],
      quiz: [
        {
          question: 'Multiple-choice question?',
          options: ['Option A', 'Option B', 'Option C', 'Option D'],
          correctIndex: 0,
          explanation: 'Why Option A is correct.',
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

export function parseStudyPackPayload(raw: string): StudyPack | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  // Deduplicate flashcards by normalized front text
  if (Array.isArray(obj.flashcards)) {
    const seen = new Set<string>();
    obj.flashcards = obj.flashcards.filter((card: any) => {
      const key = String(card?.front || '').toLowerCase().replace(/\s+/g, ' ').trim();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  // Clamp quiz options cleanly to 4 items and valid correctIndex
  if (Array.isArray(obj.quiz)) {
    obj.quiz = obj.quiz
      .map((q: any) => {
        if (!q || typeof q !== 'object') return null;
        const opts = Array.isArray(q.options)
          ? q.options.map((o: unknown) => String(o || '').trim()).filter(Boolean).slice(0, 4)
          : [];
        if (opts.length !== 4) return null;
        const idx = Number(q.correctIndex);
        return {
          question: String(q.question || '').trim(),
          options: opts,
          correctIndex: Number.isInteger(idx) && idx >= 0 && idx <= 3 ? idx : 0,
          explanation: String(q.explanation || '').trim() || 'Review the revision summary above.',
        };
      })
      .filter(Boolean);
  }

  const validated = StudyPackSchema.safeParse(obj);
  if (!validated.success) return null;
  return validated.data;
}
