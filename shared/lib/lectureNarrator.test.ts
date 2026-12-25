import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSlideNarrationPrompt,
  buildCheckpointPrompt,
  parseNarrationPayload,
  parseCheckpointPayload,
  detectVerbatimRead,
  cleanDashes,
  estimateSpeechSeconds,
  splitNarrationSegments,
  gradeCheckpointAnswer,
  NARRATION_WORD_MIN,
  NARRATION_WORD_MAX,
} from './lectureNarrator';

test('narration prompt carries the blueprint Professor Uni calibration', () => {
  const prompt = buildSlideNarrationPrompt({
    courseName: 'BITM 304 Systems Analysis and Design',
    academicLevel: 'Level 400',
    learningStyle: 'Visual',
    tone: 'Scholarly and encouraging',
    slideNumber: 12,
    totalSlides: 30,
    slideText: 'PHP variables start with a dollar sign.',
    hasImage: true,
  });
  assert.match(prompt, /Professor Uni/);
  assert.match(prompt, /Never say "This slide shows"/);
  assert.match(prompt, /120 and 180 words/);
  assert.match(prompt, /Hook/);
  assert.match(prompt, /Deep Dive/);
  assert.match(prompt, /Exam Takeaway|exam tip/i);
  assert.match(prompt, /BITM 304/);
  assert.match(prompt, /Level 400/);
  assert.match(prompt, /Slide 12 of 30/);
  assert.match(prompt, /em dashes/i);
});

test('word budget constants match the blueprint 120-180 range', () => {
  assert.equal(NARRATION_WORD_MIN, 120);
  assert.equal(NARRATION_WORD_MAX, 180);
});

test('parseNarrationPayload accepts structured JSON and estimates speech time', () => {
  const words = Array.from({ length: 150 }, () => 'word').join(' ');
  const raw = JSON.stringify({
    segments: [
      { stage: 'hook', text: words },
      { stage: 'deep_dive', text: 'Walk through the code line by line.' },
      { stage: 'takeaway', text: 'Highlight the dollar sign in your notes.' },
    ],
    exam_tip: 'PHP variables start with $.',
  });
  const script = parseNarrationPayload(raw);
  assert.ok(script);
  assert.equal(script.segments.length, 3);
  assert.equal(script.segments[0].stage, 'hook');
  assert.equal(script.examTip, 'PHP variables start with $.');
  assert.ok(script.estimatedWords >= 150);
  assert.ok(script.estimatedSeconds > 40 && script.estimatedSeconds < 90);
});

test('parseNarrationPayload salvages fenced JSON', () => {
  const raw = '```json\n{"segments":[{"stage":"hook","text":"Notice the pattern here."}],"exam_tip":"Remember the pattern."}\n```';
  const script = parseNarrationPayload(raw);
  assert.ok(script);
  assert.equal(script.segments[0].text, 'Notice the pattern here.');
});

test('parseNarrationPayload strips AI em/en dashes from segments', () => {
  const script = parseNarrationPayload(JSON.stringify({
    segments: [{ stage: 'hook', text: 'This matters — examiners test it often.' }],
    exam_tip: 'Remember this – it appears every year.',
  }));
  assert.ok(script);
  assert.ok(!script.segments[0].text.includes('—'));
  assert.ok(!script.examTip.includes('–'));
  assert.equal(cleanDashes('a — b – c'), 'a, b, c');
});

test('parseNarrationPayload rejects garbage', () => {
  assert.equal(parseNarrationPayload('no json here at all'), null);
  assert.equal(parseNarrationPayload('{"segments":[]}'), null);
});

test('detectVerbatimRead flags copied slide bullet lines', () => {
  const slideText = 'Bullet 1: introductory content about navigation elements on the page\nBullet 2: navigation links for screen readers';
  const badNarration = 'Bullet 1: introductory content about navigation elements on the page. Next point follows.';
  assert.equal(detectVerbatimRead(badNarration, slideText), true);
});

test('detectVerbatimRead allows paraphrased narration', () => {
  const slideText = 'Bullet 1: introductory content about navigation elements on the page\nThe nav element helps screen readers';
  const goodNarration = 'Notice how the nav tag tells screen readers where site navigation lives, instead of a generic division.';
  assert.equal(detectVerbatimRead(goodNarration, slideText), false);
});

test('checkpoint prompt references the just-finished slide and next slide', () => {
  const prompt = buildCheckpointPrompt({
    courseName: 'BITM 304',
    slideText: 'PHP variables start with a dollar sign, e.g. $age = 25;',
    slideNumber: 12,
    nextSlideNumber: 13,
  });
  assert.match(prompt, /Slide 12/);
  assert.match(prompt, /Slide 13/);
  assert.match(prompt, /one short question/i);
});

test('parseCheckpointPayload extracts question and accepted answers', () => {
  const raw = JSON.stringify({
    question: 'What variable syntax stores student age as a whole number in PHP?',
    accepted_answers: ['$age = 25', 'age equals 25', '$studentAge'],
  });
  const cp = parseCheckpointPayload(raw);
  assert.ok(cp);
  assert.match(cp.question, /variable syntax/i);
  assert.equal(cp.acceptedAnswers.length, 3);
  assert.equal(parseCheckpointPayload('not json'), null);
});

test('estimateSpeechSeconds uses ~150 words per minute', () => {
  assert.ok(Math.abs(estimateSpeechSeconds('word '.repeat(150)) - 60) < 3);
  assert.equal(estimateSpeechSeconds(''), 0);
});

test('gradeCheckpointAnswer accepts spoken variants and rejects wrong answers', () => {
  const cp = { question: 'PHP age variable?', acceptedAnswers: ['$age = 25', 'dollar sign age equals 25'] };
  assert.equal(gradeCheckpointAnswer(cp, 'dollar sign age equals 25').passed, true);
  assert.equal(gradeCheckpointAnswer(cp, 'you write $age = 25').passed, true);
  assert.equal(gradeCheckpointAnswer(cp, 'dollar sign age equals twenty five').passed, true);
  assert.equal(gradeCheckpointAnswer(cp, 'you use a string name').passed, false);
  assert.equal(gradeCheckpointAnswer(cp, '').passed, false);
});

test('splitNarrationSegments adds pedagogical pauses and honors break tags', () => {
  const script = parseNarrationPayload(JSON.stringify({
    segments: [
      { stage: 'hook', text: 'Consider this problem. <break time="0.6s"/> Now the answer.' },
      { stage: 'deep_dive', text: 'Walk the code.' },
      { stage: 'takeaway', text: 'Highlight it.' },
    ],
    exam_tip: 'Highlight it.',
  }))!;
  const parts = splitNarrationSegments(script);
  assert.equal(parts.length, 3);
  assert.ok(!parts[0].text.includes('<break'));
  assert.ok(parts[0].pauseAfterMs >= 600);
  assert.ok(parts[1].pauseAfterMs > 0);
  assert.equal(parts[2].pauseAfterMs, 0);
});
