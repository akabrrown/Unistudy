import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DailyQuizSchema,
  getTodayDateKey,
  buildDailyQuizPrompt,
  parseDailyQuizPayload,
} from './dailyQuiz';

const SAMPLE_DAILY_QUIZ = {
  focusSummary: 'BGEC 107 Python Control Flow & BSIT 303 Normalization',
  questions: [
    {
      courseCode: 'BGEC 107',
      topic: 'Control Flow',
      question: 'Which statement immediately exits the innermost Python loop?',
      options: ['continue', 'pass', 'break', 'return'],
      correctIndex: 2,
      explanation: 'break terminates the innermost enclosing loop immediately.',
    },
    {
      courseCode: 'BSIT 303',
      topic: '3NF Normalization',
      question: 'Third Normal Form (3NF) eliminates which type of dependency?',
      options: ['Full functional', 'Transitive', 'Trivial', 'Reflexive'],
      correctIndex: 1,
      explanation: '3NF removes transitive dependencies where a non-key attribute depends on another non-key attribute.',
    },
    {
      courseCode: 'BGEC 107',
      topic: 'Excel Formulas',
      question: 'Which Excel function searches the first column of a table and returns a value in the same row?',
      options: ['SUMIF', 'VLOOKUP', 'COUNT', 'AVERAGE'],
      correctIndex: 1,
      explanation: 'VLOOKUP performs a vertical lookup on the leftmost column of a range.',
    },
    {
      courseCode: 'BGEC 107',
      topic: 'Data Structures',
      question: 'Which Python data structure is immutable after creation?',
      options: ['list', 'dict', 'set', 'tuple'],
      correctIndex: 3,
      explanation: 'Tuples cannot be modified in place after they are created.',
    },
    {
      courseCode: 'BSIT 303',
      topic: 'SQL Keys',
      question: 'What does a Foreign Key constraint enforce between two tables?',
      options: ['Domain integrity', 'Referential integrity', 'Physical storage order', 'Index compression'],
      correctIndex: 1,
      explanation: 'A foreign key ensures child rows reference an existing primary/unique key in the parent table.',
    },
  ],
};

describe('dailyQuiz contract & parsing', () => {
  it('formats YYYY-MM-DD date keys deterministically', () => {
    assert.equal(getTodayDateKey(new Date('2026-12-29T10:00:00Z')), '2026-12-29');
  });

  it('builds a grounded daily quiz prompt from student courses and syllabus topics', () => {
    const prompt = buildDailyQuizPrompt({
      courses: [{ courseCode: 'BGEC 107', title: 'Intro to IT' }],
      outlineTopics: ['Week 8: if/elif/else', 'Week 11: try-except'],
      weakTopics: ['Database Normalization'],
    });
    assert.match(prompt, /BGEC 107/);
    assert.match(prompt, /try-except/);
    assert.match(prompt, /Database Normalization/);
    assert.match(prompt, /ONLY valid JSON/i);
  });

  it('parses fenced LLM JSON and validates 5 MCQs via Zod', () => {
    const raw = '```json\n' + JSON.stringify(SAMPLE_DAILY_QUIZ) + '\n```';
    const parsed = parseDailyQuizPayload(raw);
    assert.ok(parsed);
    assert.equal(parsed.questions.length, 5);
    assert.equal(DailyQuizSchema.safeParse(parsed).success, true);
  });

  it('returns null for invalid payloads', () => {
    assert.equal(parseDailyQuizPayload('invalid output'), null);
  });
});
