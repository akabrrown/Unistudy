/**
 * UniLecture Live — slide narration scripting (shared contract).
 *
 * Implements the UniLecture Live blueprint: Professor Uni narration in a
 * strict 3-step pedagogical arc (Hook -> Deep Dive -> Exam Takeaway),
 * 120-180 spoken words per slide, never reading bullets verbatim, plus
 * interleaved active-recall micro-checkpoints between slides.
 *
 * Pure prompt/parsing logic only — provider calls live in the backend route
 * so this module stays testable and reusable by evals.
 */

export const NARRATION_WORD_MIN = 120;
export const NARRATION_WORD_MAX = 180;
export const NARRATION_WORDS_PER_MINUTE = 150;

export type NarrationStage = 'hook' | 'deep_dive' | 'takeaway';

export interface NarrationSegment {
  stage: NarrationStage;
  text: string;
}

export interface NarrationScript {
  segments: NarrationSegment[];
  examTip: string;
  estimatedWords: number;
  estimatedSeconds: number;
}

export interface MicCheckpoint {
  question: string;
  acceptedAnswers: string[];
}

export interface SlideNarrationPromptInput {
  courseName?: string | null;
  academicLevel?: string | null;
  learningStyle?: string | null;
  tone?: string | null;
  slideNumber?: number | null;
  totalSlides?: number | null;
  slideText?: string | null;
  hasImage?: boolean;
  previousContext?: string | null;
  outlineContext?: string | null;
}

export interface CheckpointPromptInput {
  courseName?: string | null;
  academicLevel?: string | null;
  slideText: string;
  slideNumber?: number | null;
  nextSlideNumber?: number | null;
  outlineContext?: string | null;
}

function levelAdaptation(academicLevel?: string | null): string {
  const level = String(academicLevel || '').toLowerCase();
  if (/\b400\b|final year|graduate/.test(level)) {
    return 'Advanced undergraduate: emphasise architectural trade-offs, edge cases, and compiler/mechanism-level detail; skip basic definitions.';
  }
  if (/\b300\b|third year/.test(level)) {
    return 'Upper undergraduate: connect concepts to systems design decisions and common exam traps; moderate depth.';
  }
  if (/\b100\b|first year|high school/.test(level)) {
    return 'Introductory: use intuitive real-world analogies first, define every technical term in plain language, keep sentences short.';
  }
  return 'Undergraduate: balance intuition with technical precision; define terms briefly before using them.';
}

function learningStyleLine(learningStyle?: string | null): string {
  const style = String(learningStyle || '').toLowerCase();
  if (!style) return '';
  if (style.includes('visual')) return 'Learning style VISUAL: describe diagrams, layouts, and spatial relationships explicitly.';
  if (style.includes('verbal') || style.includes('auditory')) return 'Learning style VERBAL: use spoken analogies and rhythmic phrasing that register when heard, not read.';
  if (style.includes('active')) return 'Learning style ACTIVE: invite a tiny mental action ("picture yourself typing this") inside the narration.';
  if (style.includes('reflect')) return 'Learning style REFLECTIVE: pause the narration flow with a brief reflective beat before the key point.';
  return `Learning style ${String(learningStyle).toUpperCase()}: match delivery to it.`;
}

export function buildSlideNarrationPrompt(input: SlideNarrationPromptInput): string {
  const slideRef =
    input.slideNumber != null && input.totalSlides != null
      ? `Slide ${input.slideNumber} of ${input.totalSlides}`
      : input.slideNumber != null
        ? `Slide ${input.slideNumber}`
        : 'this slide';
  const styleLine = learningStyleLine(input.learningStyle);
  const lines = [
    'You are Professor Uni, an elite university lecturer known for making complex concepts crystal clear.',
    `You are delivering a live oral lecture to a university student on ${slideRef}.`,
    '',
    `COURSE CONTEXT: ${input.courseName || 'this course'}`,
    `STUDENT LEVEL:  ${input.academicLevel || 'Undergraduate'}`,
    '',
    'ORAL DELIVERY RULES:',
    '1. Speak naturally as a human professor delivering a live lecture.',
    '   Never say "This slide shows" or "As you can see".',
    '2. Explain the intuition behind the concept before breaking down the technical details.',
    '3. If there is programming code or a diagram in the slide image,',
    '   walk through it line-by-line.',
    `4. Keep the lecture pacing between ${NARRATION_WORD_MIN} and ${NARRATION_WORD_MAX} words`,
    '   (approximately 60-80 seconds of spoken narration).',
    '5. End with a one-sentence high-yield exam tip or memory anchor.',
    '',
    'CARDINAL RULE: Never read the slide bullets verbatim. Teach the meaning behind the',
    'bullet points; a great lecturer explains why the concept matters, not what the text says.',
    'Never use em dashes or en dashes in narration text; use commas or short sentences instead.',
    '',
    'STRUCTURE (strict 3-step arc):',
    '1. The Hook & Problem (~15 seconds): the problem this slide solves, as a vivid opener.',
    '2. The Deep Dive & Code Walkthrough (~45 seconds): walk the specific visual elements,',
    '   formulas, or code shown on the slide, line by line where relevant.',
    '3. The Exam Takeaway (~15 seconds): one high-yield exam tip examiners frequently test.',
    '',
    `LEVEL ADAPTATION: ${levelAdaptation(input.academicLevel)}`,
  ];
  if (styleLine) lines.push(styleLine);
  if (input.tone) lines.push(`TONE: ${input.tone} (Oxford/UPSA collegiate standard).`);
  if (input.outlineContext) {
    lines.push('', 'COURSE SYLLABUS CONTEXT (stay within this scope and exam weighting):', input.outlineContext.slice(0, 1200));
  }
  if (input.previousContext) {
    lines.push('', 'PREVIOUS SLIDE CONTEXT (do not repeat, build on it):', input.previousContext.slice(0, 1200));
  }
  lines.push(
    '',
    input.hasImage
      ? 'SLIDE IMAGE: attached. Ground every claim in what is visibly on the slide image,'
      : 'SLIDE TEXT (ground every claim in this content):',
    String(input.slideText || '').slice(0, 6000) || '(no extracted text; rely on the slide image)',
    '',
    'Return ONLY valid JSON (no markdown fences):',
    '{"segments":[{"stage":"hook","text":"..."},{"stage":"deep_dive","text":"..."},',
    '{"stage":"takeaway","text":"..."}],"exam_tip":"one sentence"}',
    'Segment texts are spoken aloud: plain sentences only, no headings, no bullet lists,',
    'no markdown. You may insert <break time="0.6s"/> for a natural pause.'
  );
  return lines.join('\n');
}

export function buildCheckpointPrompt(input: CheckpointPromptInput): string {
  const lines = [
    `You are Professor Uni, checking recall for ${input.courseName || 'this course'}.`,
    'Generate one short question (a single sentence) that a student can answer out loud',
    `immediately after Slide ${input.slideNumber ?? 'the last slide'} finishes, before moving on to Slide ${input.nextSlideNumber ?? 'the next slide'}.`,
    'The question must test the core idea of the slide just covered, be answerable in',
    'one spoken sentence, and accept the natural spoken forms of the correct answer.',
    '',
    'SLIDE CONTENT JUST COVERED:',
    String(input.slideText || '').slice(0, 4000),
    ...(input.outlineContext
      ? ['', 'SYLLABUS LEARNING OUTCOMES / EXAM FOCUS:', input.outlineContext.slice(0, 800)]
      : []),
    '',
    'Return ONLY valid JSON (no markdown fences):',
    '{"question":"...","accepted_answers":["spoken form 1","spoken form 2"]}',
  ];
  return lines.join('\n');
}

function salvageJson(raw: string): Record<string, unknown> | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(unfenced.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Strip AI-style em/en dashes from generated sentences (commas instead). */
export function cleanDashes(text: string): string {
  return String(text || '')
    .replace(/\s*[—–]+\s*/g, ', ')
    .replace(/,\s*,/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

function countWords(text: string): number {
  const trimmed = String(text || '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function estimateSpeechSeconds(text: string, wordsPerMinute = NARRATION_WORDS_PER_MINUTE): number {
  const words = countWords(text.replace(/<break[^>]*>/gi, ' '));
  if (words === 0) return 0;
  return Math.round((words / wordsPerMinute) * 60 * 10) / 10;
}

const VALID_STAGES: NarrationStage[] = ['hook', 'deep_dive', 'takeaway'];

export function parseNarrationPayload(raw: string): NarrationScript | null {
  const obj = salvageJson(raw);
  if (!obj || !Array.isArray(obj.segments)) return null;
  const segments: NarrationSegment[] = [];
  for (const item of obj.segments as Array<Record<string, unknown>>) {
    const stage = String(item?.stage || '').toLowerCase() as NarrationStage;
    const text = String(item?.text || '').trim();
    if (VALID_STAGES.includes(stage) && text) segments.push({ stage, text: cleanDashes(text) });
  }
  if (segments.length === 0) return null;
  const takeaway = [...segments].reverse().find((s) => s.stage === 'takeaway');
  const examTip =
    cleanDashes(String((obj.exam_tip as string) || (obj.examTip as string) || '')) ||
    (takeaway ? cleanDashes(takeaway.text) : '') ||
    '';
  const joined = segments.map((s) => s.text).join(' ');
  return {
    segments,
    examTip,
    estimatedWords: countWords(joined),
    estimatedSeconds: estimateSpeechSeconds(joined),
  };
}

export function parseCheckpointPayload(raw: string): MicCheckpoint | null {
  const obj = salvageJson(raw);
  if (!obj) return null;
  const question = cleanDashes(String(obj.question || ''));
  if (!question) return null;
  const rawAnswers = (obj.accepted_answers ?? obj.acceptedAnswers) as unknown;
  const acceptedAnswers = Array.isArray(rawAnswers)
    ? rawAnswers.map((a) => String(a).trim()).filter(Boolean)
    : [];
  return { question, acceptedAnswers };
}

function normalizeForMatch(text: string): string {
  return String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Flags the blueprint failure mode: the model reciting slide bullets
 * (navigation junk, "Bullet 1: ...") instead of teaching the meaning.
 */
export function detectVerbatimRead(narrationText: string, slideText: string): boolean {
  const narration = normalizeForMatch(narrationText);
  if (!narration) return false;
  if (/\bbullet\s*\d+\b/.test(narration)) return true;
  const lines = String(slideText || '')
    .split(/\n+/)
    .map((l) => normalizeForMatch(l))
    .filter((l) => l.length >= 40);
  return lines.some((line) => narration.includes(line));
}

const GRADE_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'you', 'your', 'what', 'when', 'where', 'which', 'type', 'used', 'use',
]);

function gradeTokens(text: string): string[] {
  return normalizeForMatch(text)
    .split(' ')
    .filter((t) => t.length >= 3 && !GRADE_STOPWORDS.has(t));
}

/**
 * Deterministic spoken-answer grading for micro-checkpoints: passes when the
 * answer contains an accepted phrasing verbatim, or covers most of the
 * content tokens of any accepted answer. No LLM call needed.
 */
export function gradeCheckpointAnswer(
  checkpoint: MicCheckpoint,
  userAnswer: string
): { passed: boolean; matchedAnswer: string } {
  const answer = normalizeForMatch(userAnswer);
  if (!answer) return { passed: false, matchedAnswer: '' };
  const answerTokens = new Set(gradeTokens(userAnswer));
  for (const accepted of checkpoint.acceptedAnswers) {
    const acceptedNorm = normalizeForMatch(accepted);
    if (acceptedNorm && answer.includes(acceptedNorm)) {
      return { passed: true, matchedAnswer: accepted };
    }
    const tokens = gradeTokens(accepted);
    if (tokens.length === 0) continue;
    const hits = tokens.filter((t) => answerTokens.has(t)).length;
    if (hits / tokens.length >= 0.6) return { passed: true, matchedAnswer: accepted };
  }
  return { passed: false, matchedAnswer: '' };
}

export interface SpeechChunk {
  text: string;
  stage: NarrationStage;
  /** Pause to observe after this chunk finishes speaking (ms). */
  pauseAfterMs: number;
}

const STAGE_PAUSE_MS: Record<NarrationStage, number> = {
  hook: 400,
  deep_dive: 600,
  takeaway: 0,
};

export function splitNarrationSegments(script: NarrationScript): SpeechChunk[] {
  return script.segments.map((segment, idx) => {
    let breakMs = 0;
    const text = segment.text
      .replace(/<break[^>]*time="([\d.]+)s"[^>]*\/?>/gi, (_m, secs) => {
        breakMs += Math.round(Number(secs || 0) * 1000);
        return ' ';
      })
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const isLast = idx === script.segments.length - 1;
    return {
      text,
      stage: segment.stage,
      pauseAfterMs: isLast ? 0 : STAGE_PAUSE_MS[segment.stage] + breakMs,
    };
  });
}
