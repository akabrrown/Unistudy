import { z } from 'zod';

/**
 * Shared Course Outline (Syllabus) contract, deterministic PDF URL repair,
 * LLM extraction prompt/parser, and UniLecture Live slide/context builders.
 */

export const OutlineResourceSchema = z.object({
  title: z.string().min(1).max(200),
  url: z.string().url(),
  kind: z.enum(['youtube', 'article', 'portal']).default('article'),
});

export const OutlineWeekSchema = z.object({
  weekNumber: z.number().int().min(1).max(30),
  weekRangeLabel: z.string().min(1).max(60),
  title: z.string().min(1).max(240),
  topics: z.array(z.string().min(1).max(300)).default([]),
  exercises: z.array(z.string().min(1).max(300)).default([]),
  resources: z.array(OutlineResourceSchema).default([]),
  isExamWeek: z.boolean().default(false),
  examScope: z.enum(['midterm', 'final', 'none']).default('none'),
});

export const OutlineAssessmentSchema = z.object({
  label: z.string().min(1).max(160),
  weightPercent: z.number().min(0).max(100).nullable().default(null),
  details: z.string().max(300).nullable().default(null),
});

export const CourseOutlineSchema = z.object({
  courseCode: z.string().max(40).nullable().default(null),
  courseTitle: z.string().min(1).max(240),
  creditHours: z.number().min(0).max(24).nullable().default(null),
  academicLevel: z.string().max(60).nullable().default(null),
  academicYear: z.string().max(40).nullable().default(null),
  semester: z.string().max(60).nullable().default(null),
  programme: z.string().max(200).nullable().default(null),
  leadInstructor: z.string().max(160).nullable().default(null),
  description: z.string().max(2000).nullable().default(null),
  learningOutcomes: z.array(z.string().min(1).max(400)).default([]),
  weeks: z.array(OutlineWeekSchema).min(1).max(30),
  assessments: z.array(OutlineAssessmentSchema).default([]),
  readingList: z.array(z.string().min(1).max(300)).default([]),
});

export type OutlineResource = z.infer<typeof OutlineResourceSchema>;
export type OutlineWeek = z.infer<typeof OutlineWeekSchema>;
export type OutlineAssessment = z.infer<typeof OutlineAssessmentSchema>;
export type CourseOutline = z.infer<typeof CourseOutlineSchema>;

export interface OutlineLiveSlide {
  id: string;
  slide_number: number;
  image_url: string | null;
  raw_text: string;
  explanation: string;
}

/**
 * Extracts a clean 11-character YouTube video ID from standard watch, youtu.be,
 * shorts, or embed URLs. Returns null for non-YouTube URLs.
 */
export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const v = parsed.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'embed' || parts[0] === 'shorts') && /^[A-Za-z0-9_-]{11}$/.test(parts[1] || '')) {
        return parts[1];
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function classifyResourceKind(url: string): 'youtube' | 'article' | 'portal' {
  if (extractYouTubeVideoId(url)) return 'youtube';
  const lower = url.toLowerCase();
  if (/lms|moodle|virtual|portal|login/.test(lower)) return 'portal';
  return 'article';
}

/**
 * Repairs line-wrapped URLs common in PDF text extraction (e.g. YouTube watch
 * IDs split across two lines in narrow table columns) and returns deduplicated URLs.
 */
export function extractUrlsFromText(rawText: string): string[] {
  if (!rawText) return [];
  // Rejoin a URL broken across a newline when the next line starts with a short
  // URL-safe continuation token (no spaces, not a bullet or keyword like WEEK).
  const lines = rawText.split(/\r?\n/);
  const merged: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const current = lines[i].trim();
    if (!current) continue;
    const prev = merged[merged.length - 1];
    const prevHasUrlAtEnd = prev && /https?:\/\/[^\s]+$/i.test(prev);
    const isUrlContinuation =
      prevHasUrlAtEnd &&
      /^[A-Za-z0-9_?&=%.~/#-]{1,40}$/.test(current) &&
      !/^(WEEK|Week|Click|Hands-on|Topics|Note|https?:)/i.test(current);
    if (isUrlContinuation) {
      merged[merged.length - 1] = `${prev}${current}`;
    } else {
      merged.push(current);
    }
  }

  const joined = merged.join('\n');
  const matches = joined.match(/https?:\/\/[^\s<>"')\]]+/gi) || [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const m of matches) {
    const trimmed = m.replace(/[.,;:]+$/, '');
    try {
      const u = new URL(trimmed);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      const normalized = u.toString();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        clean.push(normalized);
      }
    } catch {
      // Ignore malformed URL fragments
    }
  }
  return clean;
}

export function buildCourseOutlineExtractionPrompt(
  rawText: string,
  courseTitleHint?: string | null
): string {
  const repairedUrls = extractUrlsFromText(rawText);
  const urlBlock = repairedUrls.length
    ? `\nREPAIRED URLS FOUND IN DOCUMENT (use these exact cleaned URLs where they belong):\n${repairedUrls
        .slice(0, 60)
        .map((u) => `- ${u}`)
        .join('\n')}\n`
    : '';

  return [
    'You are an academic syllabus parser for a university learning platform.',
    'Extract the structured course outline from the syllabus text below.',
    'STRICT GROUNDING RULES:',
    '1. Extract ONLY facts, weeks, topics, exercises, URLs, assessments, and textbooks present in the source text.',
    '2. Never invent topics, weeks, instructors, weights, or URLs not supported by the text.',
    '3. Keep multi-week ranges (e.g. "Week 3 - 5") with weekNumber = 3 and weekRangeLabel = "Week 3 - 5".',
    '4. Mark isExamWeek = true for Mid-Semester Exam, Final Exam, or Revision weeks.',
    '5. Set examScope = "midterm" for weeks before/including mid-semester exams, "final" for post-midterm weeks, or "none" if no midterm is stated.',
    '6. Match each YouTube or tutorial link to the exact week it appears in, using the repaired URLs.',
    courseTitleHint ? `COURSE HINT: ${courseTitleHint}` : '',
    urlBlock,
    'SOURCE SYLLABUS TEXT:',
    rawText.slice(0, 28000),
    '',
    'Return ONLY valid JSON matching this exact shape (no markdown fences, no commentary):',
    JSON.stringify({
      courseCode: 'BGEC 107',
      courseTitle: 'Introduction to Information Technology',
      creditHours: 3,
      academicLevel: 'Level 100',
      academicYear: '2024/2025',
      semester: 'First',
      programme: 'All undergraduate programmes',
      leadInstructor: 'Dr ...',
      description: 'Short course description',
      learningOutcomes: ['Outcome 1'],
      weeks: [
        {
          weekNumber: 1,
          weekRangeLabel: 'Week 1',
          title: 'Week topic title',
          topics: ['Subtopic 1'],
          exercises: ['Hands-on exercise'],
          resources: [{ title: 'Video or tutorial label', url: 'https://...', kind: 'youtube' }],
          isExamWeek: false,
          examScope: 'midterm',
        },
      ],
      assessments: [{ label: 'End of Semester Exams', weightPercent: 60, details: null }],
      readingList: ['Author (Year). Title.'],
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

export function parseCourseOutlinePayload(raw: string): CourseOutline | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  // Normalize resource URLs and filter out malformed links before Zod validation
  if (Array.isArray(obj.weeks)) {
    obj.weeks = obj.weeks.map((w: any, idx: number) => {
      if (!w || typeof w !== 'object') return w;
      const rawResources = Array.isArray(w.resources) ? w.resources : [];
      const cleanResources = rawResources
        .map((r: any) => {
          const url = typeof r?.url === 'string' ? r.url.trim().replace(/\s+/g, '') : '';
          try {
            const parsedUrl = new URL(url);
            if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') return null;
            return {
              title: String(r?.title || parsedUrl.hostname).trim().slice(0, 200) || 'Resource',
              url: parsedUrl.toString(),
              kind: classifyResourceKind(parsedUrl.toString()),
            };
          } catch {
            return null;
          }
        })
        .filter(Boolean);

      const weekNumber = Number.isFinite(Number(w.weekNumber))
        ? Math.max(1, Math.min(30, Math.round(Number(w.weekNumber))))
        : idx + 1;

      const title = String(w.title || `Week ${weekNumber}`).trim().slice(0, 240);
      const isExamWeek =
        typeof w.isExamWeek === 'boolean'
          ? w.isExamWeek
          : /mid-?sem|exam|revision|test/i.test(title);

      return {
        weekNumber,
        weekRangeLabel: String(w.weekRangeLabel || `Week ${weekNumber}`).trim().slice(0, 60),
        title,
        topics: Array.isArray(w.topics)
          ? w.topics.map((t: unknown) => String(t || '').trim()).filter(Boolean).slice(0, 25)
          : [],
        exercises: Array.isArray(w.exercises)
          ? w.exercises.map((e: unknown) => String(e || '').trim()).filter(Boolean).slice(0, 10)
          : [],
        resources: cleanResources,
        isExamWeek,
        examScope:
          w.examScope === 'midterm' || w.examScope === 'final' || w.examScope === 'none'
            ? w.examScope
            : 'none',
      };
    });
  }

  const result = CourseOutlineSchema.safeParse(obj);
  if (!result.success) return null;
  return result.data;
}

/**
 * Converts a week (or the full outline) into playable Outline Live Slides for
 * UniLecture Live so students can start an interactive voice lecture on Day 1
 * before uploading slides. Every slide is clearly tagged "Based on Course Outline".
 */
export function buildOutlineLiveSlides(
  outline: CourseOutline,
  weekNumber?: number | null
): OutlineLiveSlide[] {
  const targetWeeks =
    weekNumber != null
      ? outline.weeks.filter((w) => w.weekNumber === weekNumber)
      : outline.weeks;

  const weeksToUse = targetWeeks.length > 0 ? targetWeeks : outline.weeks.slice(0, 1);
  const slides: OutlineLiveSlide[] = [];
  let num = 1;

  const assessmentSummary = outline.assessments
    .map((a) => (a.weightPercent != null ? `${a.label} (${a.weightPercent}%)` : a.label))
    .join(', ');

  for (const wk of weeksToUse) {
    // Slide 1: Overview & Scope
    const overviewLines = [
      `Based on Course Outline — ${outline.courseCode ? `${outline.courseCode}: ` : ''}${outline.courseTitle}`,
      `${wk.weekRangeLabel}: ${wk.title}`,
      outline.academicLevel ? `Level: ${outline.academicLevel}` : '',
      wk.examScope !== 'none' ? `Exam Relevance: ${wk.examScope === 'midterm' ? 'Mid-Semester & Final Exam Scope' : 'End-of-Semester Final Exam Scope'}` : '',
      assessmentSummary ? `Course Grading: ${assessmentSummary}` : '',
      wk.topics.length ? `Key Topics:\n${wk.topics.map((t) => `- ${t}`).join('\n')}` : '',
      outline.learningOutcomes.length
        ? `Course Learning Outcomes:\n${outline.learningOutcomes.slice(0, 4).map((o) => `- ${o}`).join('\n')}`
        : '',
    ].filter(Boolean);

    slides.push({
      id: `outline-w${wk.weekNumber}-s${num}`,
      slide_number: num++,
      image_url: null,
      raw_text: overviewLines.join('\n\n'),
      explanation: `Syllabus overview for ${wk.weekRangeLabel}: ${wk.title}.`,
    });

    // Slide 2+: Deep-dive topic chunks (2-3 topics per slide for crisp 60-80s narration)
    if (wk.topics.length > 0) {
      for (let i = 0; i < wk.topics.length; i += 3) {
        const chunk = wk.topics.slice(i, i + 3);
        const body = [
          `Based on Course Outline — ${wk.weekRangeLabel}: ${wk.title} (Part ${Math.floor(i / 3) + 1})`,
          'Core Concepts to Master:',
          ...chunk.map((t) => `- ${t}`),
          outline.description ? `Course Context: ${outline.description}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        slides.push({
          id: `outline-w${wk.weekNumber}-s${num}`,
          slide_number: num++,
          image_url: null,
          raw_text: body,
          explanation: `Deep dive on ${chunk.join('; ')}.`,
        });
      }
    }

    // Final Slide for the Week: Hands-on Exercises & Lecturer Resources
    if (wk.exercises.length > 0 || wk.resources.length > 0) {
      const practiceLines = [
        `Based on Course Outline — ${wk.weekRangeLabel} Practice & Recommended Resources`,
        wk.exercises.length
          ? `Hands-On Exercises & Application:\n${wk.exercises.map((e) => `- ${e}`).join('\n')}`
          : '',
        wk.resources.length
          ? `Lecturer-Recommended Links:\n${wk.resources.map((r) => `- ${r.title}: ${r.url}`).join('\n')}`
          : '',
      ].filter(Boolean);

      slides.push({
        id: `outline-w${wk.weekNumber}-s${num}`,
        slide_number: num++,
        image_url: null,
        raw_text: practiceLines.join('\n\n'),
        explanation: `Applied exercises and official tutorial links for ${wk.weekRangeLabel}.`,
      });
    }
  }

  return slides;
}

/**
 * Produces a concise syllabus-context snippet (<= 1200 chars) injected into
 * UniLecture Live narration, checkpoints, and Gemini Live sessions so
 * Professor Uni stays aligned with the course's level, CLOs, and grading weights.
 */
export function buildOutlineNarrationContext(
  outline: CourseOutline,
  weekNumber?: number | null
): string {
  const parts: string[] = [];
  const header = [
    outline.courseCode,
    outline.courseTitle,
    outline.academicLevel,
    outline.creditHours != null ? `${outline.creditHours} credits` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  parts.push(`OFFICIAL SYLLABUS: ${header}`);

  if (outline.assessments.length > 0) {
    const weights = outline.assessments
      .map((a) => (a.weightPercent != null ? `${a.label} ${a.weightPercent}%` : a.label))
      .join(', ');
    parts.push(`ASSESSMENT WEIGHTS: ${weights}`);
  }

  if (weekNumber != null) {
    const wk = outline.weeks.find((w) => w.weekNumber === weekNumber);
    if (wk) {
      parts.push(
        `ACTIVE WEEK (${wk.weekRangeLabel}): ${wk.title}. Topics: ${wk.topics.slice(0, 6).join('; ')}`
      );
      if (wk.exercises.length > 0) {
        parts.push(`WEEK EXERCISES: ${wk.exercises.slice(0, 3).join('; ')}`);
      }
    }
  }

  if (outline.learningOutcomes.length > 0) {
    parts.push(`LEARNING OUTCOMES: ${outline.learningOutcomes.slice(0, 4).join(' | ')}`);
  }

  return parts.join('\n').slice(0, 1200);
}
