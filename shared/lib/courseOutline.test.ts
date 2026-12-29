import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CourseOutlineSchema,
  extractUrlsFromText,
  extractYouTubeVideoId,
  buildCourseOutlineExtractionPrompt,
  parseCourseOutlinePayload,
  buildOutlineLiveSlides,
  buildOutlineNarrationContext,
  type CourseOutline,
} from './courseOutline';

const SAMPLE_BGEC_OUTLINE: CourseOutline = {
  courseCode: 'BGEC 107',
  courseTitle: 'Introduction to Information Technology',
  creditHours: 3,
  academicLevel: 'Level 100',
  academicYear: '2024/2025',
  semester: 'First',
  programme: 'All undergraduate programmes',
  leadInstructor: 'Dr Isaac Asampana',
  description: 'Introduces IT fundamentals, Internet, MS Word, MS Excel, and introductory Python programming.',
  learningOutcomes: [
    'Demonstrate knowledge of core IT concepts and the Internet.',
    'Use Microsoft Word and Excel for document and spreadsheet management.',
    'Write, execute, and debug basic Python programs with functions and file handling.',
  ],
  weeks: [
    {
      weekNumber: 1,
      weekRangeLabel: 'Week 1',
      title: 'Introduction to Information Technology & The Internet',
      topics: ['Definition and scope of IT', 'Hardware and software components', 'Web browsers and online security'],
      exercises: [],
      resources: [
        { title: 'Definition and scope of IT', url: 'https://www.youtube.com/watch?v=O2Qh89orXL4', kind: 'youtube' },
      ],
      isExamWeek: false,
      examScope: 'midterm',
    },
    {
      weekNumber: 7,
      weekRangeLabel: 'Week 7',
      title: 'Mid-Semester Examinations',
      topics: ['Mid-Semester Examinations covering Weeks 1-6'],
      exercises: [],
      resources: [],
      isExamWeek: true,
      examScope: 'midterm',
    },
    {
      weekNumber: 11,
      weekRangeLabel: 'Week 11',
      title: 'Functions & Error Handling',
      topics: ['Defining and calling functions', 'Scope and lifetime of variables', 'Understanding exceptions: try-except blocks'],
      exercises: ['Write a calculator function with error handling'],
      resources: [
        { title: 'Python Error Handling', url: 'https://www.youtube.com/watch?v=6SPDvPK38tw', kind: 'youtube' },
      ],
      isExamWeek: false,
      examScope: 'final',
    },
  ],
  assessments: [
    { label: 'Interim Assessment Exams', weightPercent: 30, details: '5 random assessments' },
    { label: 'Take-home Assignments', weightPercent: 5, details: '3 take-home assignments' },
    { label: 'Attendance', weightPercent: 5, details: null },
    { label: 'End of Semester Exams', weightPercent: 60, details: null },
  ],
  readingList: [
    'Williams B. K. & Sawyer S. C. (2015). Using Information Technology.',
    'Ray Yao (2015). Python Programming for beginners Quick Start Guide.',
  ],
};

describe('courseOutline URL extraction & normalization', () => {
  it('rejoins line-wrapped YouTube URLs from UPSA PDF text and extracts video IDs', () => {
    const wrappedPdf = `
      WEEK 1 Introduction to IT
      o https://www.youtube.com/watch?v=O2Qh89orX
      L4
      o https://www.youtube.com/watch?v=Zp5
      MuPOtsSY
      Click: https://edu.gcfglobal.org/en/excel2016/
    `;
    const urls = extractUrlsFromText(wrappedPdf);
    assert.ok(urls.includes('https://www.youtube.com/watch?v=O2Qh89orXL4'));
    assert.ok(urls.includes('https://www.youtube.com/watch?v=Zp5MuPOtsSY'));
    assert.ok(urls.includes('https://edu.gcfglobal.org/en/excel2016/'));
    assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=O2Qh89orXL4'), 'O2Qh89orXL4');
    assert.equal(extractYouTubeVideoId('https://youtu.be/6SPDvPK38tw?t=12'), '6SPDvPK38tw');
    assert.equal(extractYouTubeVideoId('https://edu.gcfglobal.org/en/excel2016/'), null);
  });
});

describe('courseOutline extraction prompt & JSON parsing', () => {
  it('builds a grounded extraction prompt containing the raw syllabus text', () => {
    const prompt = buildCourseOutlineExtractionPrompt('WEEK 1: Intro to IT\nWEEK 7: Mid-Semester', 'BGEC 107');
    assert.match(prompt, /BGEC 107/);
    assert.match(prompt, /WEEK 1: Intro to IT/);
    assert.match(prompt, /ONLY valid JSON/i);
  });

  it('parses fenced LLM JSON, normalizes resources, and validates via Zod', () => {
    const raw = '```json\n' + JSON.stringify(SAMPLE_BGEC_OUTLINE) + '\n```';
    const parsed = parseCourseOutlinePayload(raw);
    assert.ok(parsed);
    assert.equal(parsed.courseCode, 'BGEC 107');
    assert.equal(parsed.weeks.length, 3);
    assert.equal(parsed.assessments[3].weightPercent, 60);
    assert.equal(CourseOutlineSchema.safeParse(parsed).success, true);
  });

  it('returns null on completely invalid non-JSON output', () => {
    assert.equal(parseCourseOutlinePayload('Sorry I cannot parse this.'), null);
  });
});

describe('courseOutline -> UniLecture Live integration', () => {
  it('builds playable outline live slides for a single week with Based on Course Outline framing', () => {
    const slides = buildOutlineLiveSlides(SAMPLE_BGEC_OUTLINE, 11);
    assert.ok(slides.length >= 2);
    assert.match(slides[0].raw_text || '', /Based on Course Outline/i);
    assert.match(slides[0].raw_text || '', /Week 11/i);
    assert.match(slides[0].raw_text || '', /Functions & Error Handling/i);
    const combined = slides.map((s) => s.raw_text || '').join('\n');
    assert.match(combined, /try-except/i);
    assert.match(combined, /calculator function/i);
    assert.match(combined, /6SPDvPK38tw/);
  });

  it('builds concise syllabus narration context for Professor Uni under 1200 chars', () => {
    const ctx = buildOutlineNarrationContext(SAMPLE_BGEC_OUTLINE, 11);
    assert.ok(ctx.length > 50 && ctx.length <= 1200);
    assert.match(ctx, /BGEC 107/);
    assert.match(ctx, /Level 100/);
    assert.match(ctx, /60%/);
    assert.match(ctx, /Week 11/);
    assert.match(ctx, /Functions & Error Handling/);
  });
});
