import type { CourseOutline, OutlineWeek, OutlineAssessment } from './courseOutline';

export type ExamKitScope = 'midterm' | 'final';

export interface ExamKitLecture {
  id: string;
  title: string;
  week?: number | null;
  slide_count?: number | null;
}

export interface ExamKitPaper {
  id: string;
  title?: string | null;
  year?: number | null;
  exam_type?: string | null;
}

export interface ExamChecklistItem {
  id: string;
  label: string;
  sublabel: string;
  category: 'week' | 'lecture' | 'paper';
  weekNumber?: number | null;
  targetId?: string;
}

export interface CountdownDayPlan {
  day: number;
  label: string;
  focus: string;
  tasks: string[];
}

export interface ExamMethodologyStep {
  title: string;
  detail: string;
}

export interface CourseExamKit {
  scope: ExamKitScope;
  courseCode: string;
  courseTitle: string;
  academicLevel: string | null;
  targetWeeks: OutlineWeek[];
  matchedLectures: ExamKitLecture[];
  matchedPapers: ExamKitPaper[];
  assessments: OutlineAssessment[];
  learningOutcomes: string[];
  checklist: ExamChecklistItem[];
  countdownPlan: CountdownDayPlan[];
  methodology: ExamMethodologyStep[];
}

export interface BuildExamKitInput {
  courseCode?: string | null;
  courseTitle?: string | null;
  outline?: CourseOutline | null;
  lectures: ExamKitLecture[];
  pastPapers: ExamKitPaper[];
  scope: ExamKitScope;
}

function isMidtermPaper(p: ExamKitPaper): boolean {
  const combined = `${p.exam_type || ''} ${p.title || ''}`.toLowerCase();
  return /mid-?sem|interim|midterm|ia\b|quiz/.test(combined);
}

export function buildCourseExamKit(input: BuildExamKitInput): CourseExamKit {
  const code = (input.courseCode || input.outline?.courseCode || 'COURSE').trim();
  const title = (input.courseTitle || input.outline?.courseTitle || 'Course Exam Kit').trim();
  const allWeeks = input.outline?.weeks || [];
  const teachingWeeks = allWeeks.filter((w) => !w.isExamWeek);

  const midtermBoundaryWeek =
    allWeeks.find((w) => w.isExamWeek && /mid-?sem|midterm/i.test(w.title))?.weekNumber ?? 7;

  const targetWeeks =
    input.scope === 'midterm'
      ? teachingWeeks.filter(
          (w) => w.examScope === 'midterm' || (w.examScope === 'none' && w.weekNumber < midtermBoundaryWeek)
        )
      : teachingWeeks;

  const matchedLectures =
    input.scope === 'midterm'
      ? input.lectures.filter((l, idx) => (l.week ?? idx + 1) < midtermBoundaryWeek)
      : input.lectures;

  const matchedPapers =
    input.scope === 'midterm'
      ? input.pastPapers.filter(isMidtermPaper)
      : input.pastPapers.filter((p) => !isMidtermPaper(p));

  const effectivePapers = matchedPapers.length > 0 ? matchedPapers : input.pastPapers;

  // Build unified readiness checklist
  const checklist: ExamChecklistItem[] = [];
  for (const wk of targetWeeks) {
    checklist.push({
      id: `wk-${wk.weekNumber}`,
      label: `${wk.weekRangeLabel}: ${wk.title}`,
      sublabel: wk.topics.slice(0, 3).join(' · ') || 'Review weekly concepts',
      category: 'week',
      weekNumber: wk.weekNumber,
    });
  }
  if (targetWeeks.length === 0) {
    for (const lec of matchedLectures) {
      checklist.push({
        id: `lec-${lec.id}`,
        label: lec.title,
        sublabel: `${lec.slide_count || 0} slides`,
        category: 'lecture',
        targetId: lec.id,
      });
    }
  }
  for (const p of effectivePapers.slice(0, 4)) {
    checklist.push({
      id: `paper-${p.id}`,
      label: p.title || `${code} ${p.year || ''} Past Paper`.trim(),
      sublabel: 'Complete 1 timed mock & review marking rubric',
      category: 'paper',
      targetId: p.id,
    });
  }

  // Build deterministic 7-day countdown timetable
  const topicSources =
    targetWeeks.length > 0
      ? targetWeeks.map((w) => `${w.weekRangeLabel}: ${w.title}`)
      : matchedLectures.map((l) => l.title);

  const studyDays = 5;
  const perDay = Math.max(1, Math.ceil(topicSources.length / studyDays));
  const countdownPlan: CountdownDayPlan[] = [];

  for (let d = 1; d <= 5; d++) {
    const slice = topicSources.slice((d - 1) * perDay, d * perDay);
    countdownPlan.push({
      day: d,
      label: `Day ${d} (T-${8 - d})`,
      focus: slice.length > 0 ? slice[0] : 'Core Concept Consolidation',
      tasks:
        slice.length > 0
          ? [
              ...slice.map((s) => `Revise & summarize: ${s}`),
              'Complete 15 spaced-repetition flashcards on weak terms',
            ]
          : [
              'Review your weakest blind-spot topics from Analytics',
              'Run a 10-question practice drill',
            ],
    });
  }

  countdownPlan.push({
    day: 6,
    label: 'Day 6 (T-2)',
    focus: 'Full Timed Past-Paper Simulation',
    tasks: [
      effectivePapers[0]
        ? `Sit timed mock: ${effectivePapers[0].title || 'Latest Past Paper'}`
        : 'Complete a full timed course quiz under exam conditions',
      'Review every lost mark against the AI Examiner rubric',
    ],
  });

  countdownPlan.push({
    day: 7,
    label: 'Day 7 (Exam Eve)',
    focus: 'Light Recall & Formula / Definition Sweep',
    tasks: [
      'Print or skim your Course Revision Sheet & Mind Maps (no new heavy chapters)',
      'Rehearse exam-day time allocation and rest early',
    ],
  });

  const examWeight =
    input.outline?.assessments.find((a) =>
      input.scope === 'midterm'
        ? /mid|interim|ia/i.test(a.label)
        : /end|final/i.test(a.label)
    )?.weightPercent ?? (input.scope === 'midterm' ? 30 : 60);

  const methodology: ExamMethodologyStep[] = [
    {
      title: '1. First 5 Minutes — Question Triage',
      detail: `Scan the full ${code} paper before writing. Identify compulsory sections and rank optional questions by confidence so you secure high-certainty marks first.`,
    },
    {
      title: '2. Mark-to-Minute Budget',
      detail: `Allocate time strictly in proportion to marks (for a 120-minute, 100-mark paper worth ${examWeight}% of your grade, spend ~1.1 minutes per mark and keep 10 minutes for final review).`,
    },
    {
      title: '3. Structured Academic Answers (PEEL / Stepwise)',
      detail: 'For theory/essay prompts, state the clear definition first, explain the mechanism or rule, give one concrete example, and link back to the question. For STEM/code prompts, show every intermediate step for partial credit.',
    },
    {
      title: '4. Final 10-Minute Audit',
      detail: 'Verify units, formula signs, syntax edge cases, and confirm every sub-part (a, b, c) of your chosen questions has been answered.',
    },
  ];

  return {
    scope: input.scope,
    courseCode: code,
    courseTitle: title,
    academicLevel: input.outline?.academicLevel || null,
    targetWeeks,
    matchedLectures,
    matchedPapers: effectivePapers,
    assessments: input.outline?.assessments || [],
    learningOutcomes: input.outline?.learningOutcomes || [],
    checklist,
    countdownPlan,
    methodology,
  };
}

export function buildPrintableCourseMarkdown(kit: CourseExamKit): string {
  const lines: string[] = [
    `# ${kit.courseCode} — ${kit.courseTitle}`,
    `**${kit.scope === 'midterm' ? 'Mid-Semester' : 'End-of-Semester Final'} Exam Revision Booklet**${
      kit.academicLevel ? ` · ${kit.academicLevel}` : ''
    }`,
    '',
  ];

  if (kit.assessments.length > 0) {
    lines.push('## Assessment Weights');
    for (const a of kit.assessments) {
      lines.push(
        `- **${a.label}:** ${a.weightPercent != null ? `${a.weightPercent}%` : 'Included'}${
          a.details ? ` (${a.details})` : ''
        }`
      );
    }
    lines.push('');
  }

  if (kit.targetWeeks.length > 0) {
    lines.push('## Exam Scope & Weekly Topics');
    for (const wk of kit.targetWeeks) {
      lines.push(`### ${wk.weekRangeLabel}: ${wk.title}`);
      for (const t of wk.topics) lines.push(`- ${t}`);
      if (wk.exercises.length > 0) {
        lines.push(`- **Practice:** ${wk.exercises.join('; ')}`);
      }
      lines.push('');
    }
  } else if (kit.matchedLectures.length > 0) {
    lines.push('## Covered Lecture Modules');
    for (const l of kit.matchedLectures) {
      lines.push(`- ${l.title} (${l.slide_count || 0} slides)`);
    }
    lines.push('');
  }

  if (kit.learningOutcomes.length > 0) {
    lines.push('## Course Learning Outcomes');
    kit.learningOutcomes.forEach((lo, i) => lines.push(`${i + 1}. ${lo}`));
    lines.push('');
  }

  lines.push('## Exam-Day Answering Methodology');
  for (const m of kit.methodology) {
    lines.push(`- **${m.title}:** ${m.detail}`);
  }

  return lines.join('\n');
}
