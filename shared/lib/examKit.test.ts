import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCourseExamKit,
  buildPrintableCourseMarkdown,
} from './examKit';
import type { CourseOutline } from './courseOutline';

const SAMPLE_OUTLINE: CourseOutline = {
  courseCode: 'BGEC 107',
  courseTitle: 'Introduction to Information Technology',
  creditHours: 3,
  academicLevel: 'Level 100',
  academicYear: '2024/2025',
  semester: 'First',
  programme: 'All undergraduate programmes',
  leadInstructor: 'Dr Isaac Asampana',
  description: 'IT fundamentals, Word, Excel, and Python.',
  learningOutcomes: [
    'Demonstrate knowledge of core IT concepts and the Internet.',
    'Use Microsoft Word and Excel effectively.',
    'Write and debug Python programs with functions and file handling.',
  ],
  weeks: [
    {
      weekNumber: 1,
      weekRangeLabel: 'Week 1',
      title: 'Intro to IT & The Internet',
      topics: ['Hardware & software', 'Web browsers'],
      exercises: [],
      resources: [],
      isExamWeek: false,
      examScope: 'midterm',
    },
    {
      weekNumber: 3,
      weekRangeLabel: 'Week 3 - 5',
      title: 'Microsoft Excel',
      topics: ['SUM, AVERAGE, IF, VLOOKUP', 'Pivot tables'],
      exercises: ['Budget sheet'],
      resources: [],
      isExamWeek: false,
      examScope: 'midterm',
    },
    {
      weekNumber: 7,
      weekRangeLabel: 'Week 7',
      title: 'Mid-Semester Examinations',
      topics: [],
      exercises: [],
      resources: [],
      isExamWeek: true,
      examScope: 'midterm',
    },
    {
      weekNumber: 11,
      weekRangeLabel: 'Week 11',
      title: 'Functions & Error Handling',
      topics: ['def functions', 'try-except blocks'],
      exercises: ['Calculator with try-except'],
      resources: [],
      isExamWeek: false,
      examScope: 'final',
    },
  ],
  assessments: [
    { label: 'Interim Assessment Exams', weightPercent: 30, details: null },
    { label: 'End of Semester Exams', weightPercent: 60, details: null },
  ],
  readingList: ['Williams & Sawyer (2015). Using Information Technology.'],
};

describe('examKit deterministic builder', () => {
  it('filters midterm scope cleanly to pre-midterm teaching weeks and mid-sem papers', () => {
    const kit = buildCourseExamKit({
      courseCode: 'BGEC 107',
      courseTitle: 'Introduction to IT',
      outline: SAMPLE_OUTLINE,
      lectures: [{ id: 'l1', title: 'Week 1 IT Basics', week: 1, slide_count: 20 }],
      pastPapers: [
        { id: 'p1', title: '2025 Mid-Semester Exam', year: 2025, exam_type: 'mid-semester' },
        { id: 'p2', title: '2025 Final Exam', year: 2025, exam_type: 'end-semester' },
      ],
      scope: 'midterm',
    });

    assert.equal(kit.scope, 'midterm');
    assert.equal(kit.targetWeeks.length, 2);
    assert.equal(kit.matchedPapers.length, 1);
    assert.equal(kit.matchedPapers[0].id, 'p1');
    assert.equal(kit.countdownPlan.length, 7);
    assert.ok(kit.methodology.length >= 3);
  });

  it('includes all teaching weeks in final scope and generates printable revision markdown', () => {
    const kit = buildCourseExamKit({
      courseCode: 'BGEC 107',
      courseTitle: 'Introduction to IT',
      outline: SAMPLE_OUTLINE,
      lectures: [{ id: 'l1', title: 'Week 1 IT Basics', week: 1, slide_count: 20 }],
      pastPapers: [
        { id: 'p2', title: '2025 Final Exam', year: 2025, exam_type: 'end-semester' },
      ],
      scope: 'final',
    });

    assert.equal(kit.targetWeeks.length, 3);
    assert.equal(kit.matchedPapers.length, 1);
    const md = buildPrintableCourseMarkdown(kit);
    assert.match(md, /BGEC 107/);
    assert.match(md, /Microsoft Excel/);
    assert.match(md, /Functions & Error Handling/);
    assert.match(md, /60%/);
  });
});
