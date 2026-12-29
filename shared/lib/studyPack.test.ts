import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  StudyPackSchema,
  buildStudyPackPrompt,
  parseStudyPackPayload,
  type StudyPack,
} from './studyPack';

const SAMPLE_PACK: StudyPack = {
  title: 'Python Functions and Exception Handling',
  revisionSummary: '## Core Concepts\nFunctions package reusable logic with parameters and return values. Use `try` and `except` to catch runtime errors cleanly.',
  keyTakeaways: [
    'Local variables exist only inside the function scope.',
    'Always catch specific exceptions like ValueError or ZeroDivisionError before generic Exception.',
  ],
  flashcards: [
    {
      front: 'What is the purpose of a return statement in a Python function?',
      back: 'It exits the function and passes a computed value back to the caller.',
    },
    {
      front: 'When does an except block execute?',
      back: 'Only when an exception matching its type is raised inside the paired try block.',
    },
  ],
  quiz: [
    {
      question: 'Which exception is raised when dividing a number by zero in Python?',
      options: ['ValueError', 'ZeroDivisionError', 'TypeError', 'IndexError'],
      correctIndex: 1,
      explanation: 'Python raises ZeroDivisionError whenever the denominator in division or modulo is zero.',
    },
    {
      question: 'What happens to a local variable defined inside a function once the function finishes?',
      options: [
        'It becomes global automatically',
        'It is destroyed when the function scope exits',
        'It is saved to disk',
        'It raises a NameError inside the function',
      ],
      correctIndex: 1,
      explanation: 'Local variables live only for the lifetime of the function call.',
    },
  ],
};

describe('studyPack prompt & parsing', () => {
  it('builds a grounded prompt from scanned notes', () => {
    const prompt = buildStudyPackPrompt({
      sourceMode: 'notes',
      notesText: '## Functions\nUse def name(args): and try/except blocks.',
      courseHint: 'BGEC 107',
    });
    assert.match(prompt, /BGEC 107/);
    assert.match(prompt, /try\/except/);
    assert.match(prompt, /ONLY valid JSON/i);
  });

  it('builds a topic-mode prompt when student types a lesson title', () => {
    const prompt = buildStudyPackPrompt({
      sourceMode: 'topic',
      topicTitle: 'Damped Harmonic Oscillators',
    });
    assert.match(prompt, /Damped Harmonic Oscillators/);
    assert.match(prompt, /revisionSummary/);
  });

  it('parses fenced LLM JSON, validates via Zod, and deduplicates flashcards', () => {
    const dupPack = {
      ...SAMPLE_PACK,
      flashcards: [...SAMPLE_PACK.flashcards, SAMPLE_PACK.flashcards[0]],
    };
    const raw = '```json\n' + JSON.stringify(dupPack) + '\n```';
    const parsed = parseStudyPackPayload(raw);
    assert.ok(parsed);
    assert.equal(parsed.flashcards.length, 2);
    assert.equal(parsed.quiz.length, 2);
    assert.equal(StudyPackSchema.safeParse(parsed).success, true);
  });

  it('rejects malformed non-JSON payloads cleanly', () => {
    assert.equal(parseStudyPackPayload('not json at all'), null);
  });
});
