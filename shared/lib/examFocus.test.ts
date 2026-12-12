import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseLecturerAreasInput,
  computeAreasHash,
  matchSlidesAndQuestionsToAreas,
  buildExamFocusSynthesisPrompt,
  parseExamFocusSynthesisJson,
  buildDeterministicExamFocusSummary,
  buildGapPracticeQuestionsPrompt,
  parseGapPracticeQuestionsJson,
  buildDeterministicGapPracticeQuestions,
  parseExamBlueprint,
  buildDeterministicMockExam,
  computeMockSectionScores,
  updateMasteryFromEvidence,
  computeExamReadiness,
} from './examFocus';

test('parseLecturerAreasInput normalizes numbered, bulleted, comma/semicolon lists and caps duplicates', () => {
  const raw = `
    1. Boyce-Codd Normal Form (BCNF) & Functional Dependencies
    - Two-Phase Locking (2PL) and Deadlock Prevention
    • BCNF & Functional Dependencies
    Topic 3: Star Schema, ETL vs ELT; OLAP Cubes
    * Query Optimization & B-Tree Indexing
  `;
  const areas = parseLecturerAreasInput(raw);
  assert.deepEqual(areas, [
    'Boyce-Codd Normal Form (BCNF) & Functional Dependencies',
    'Two-Phase Locking (2PL) and Deadlock Prevention',
    'BCNF & Functional Dependencies',
    'Star Schema, ETL vs ELT',
    'OLAP Cubes',
    'Query Optimization & B-Tree Indexing',
  ]);
  assert.deepEqual(parseLecturerAreasInput('   \n  -  '), []);
});

test('parseLecturerAreasInput deduplicates exact case-insensitive items and enforces max 25 limit', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `${i + 1}. Exam Area Topic ${i + 1}`);
  lines.push('exam area topic 1');
  const parsed = parseLecturerAreasInput(lines.join('\n'));
  assert.equal(parsed.length, 25);
  assert.equal(parsed[0], 'Exam Area Topic 1');
});

test('computeAreasHash is order/whitespace invariant for identical normalized area sets', () => {
  const h1 = computeAreasHash(['Database Normalization (BCNF)', 'Two-Phase Locking']);
  const h2 = computeAreasHash(['two-phase locking', '  Database   Normalization (BCNF) ']);
  const h3 = computeAreasHash(['Query Optimization']);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

test('matchSlidesAndQuestionsToAreas matches slides and past questions via phrases + academic acronyms and flags coverage gaps', () => {
  const areas = [
    'BCNF & Database Normalization',
    '2PL Concurrency Control',
    'Distributed Blockchain Consensus',
  ];

  const slides = [
    {
      slide_id: 's1',
      lecture_id: 'l1',
      lecture_title: 'Week 3 Normalization',
      week: 3,
      slide_number: 12,
      image_url: 'https://res.cloudinary.com/demo/image/upload/s12.webp',
      raw_text: 'Boyce-Codd Normal Form requires every determinant X in X -> Y to be a superkey. Decomposition removes redundancy.',
      explanation: 'Key rule for normalization in relational schemas.',
    },
    {
      slide_id: 's2',
      lecture_id: 'l2',
      lecture_title: 'Week 7 Transactions',
      week: 7,
      slide_number: 5,
      image_url: 'https://res.cloudinary.com/demo/image/upload/s5.webp',
      raw_text: 'Two-Phase Locking separates growing phase (acquiring locks) and shrinking phase (releasing locks) to enforce serializability.',
      explanation: null,
    },
    {
      slide_id: 's3',
      lecture_id: 'l1',
      lecture_title: 'Week 3 Normalization',
      week: 3,
      slide_number: 1,
      image_url: 'https://res.cloudinary.com/demo/image/upload/s1.webp',
      raw_text: 'Course Overview and Office Hours BSIT 303',
      explanation: null,
    },
  ];

  const questions = [
    {
      question_id: 'q1',
      paper_id: 'p1',
      paper_title: 'BSIT303 2025 Final Exam',
      year: 2025,
      exam_type: 'end-semester',
      question_number: '1',
      text_content: 'Define Boyce-Codd Normal Form and decompose relation R(A,B,C) given functional dependency B -> C.\nA. B is superkey\nB. A is partial\nC. Transitive only\nD. None',
      extracted_topic: 'MCQ|Normalization',
      marks_available: 1,
    },
    {
      question_id: 'q2',
      paper_id: 'p1',
      paper_title: 'BSIT303 2025 Final Exam',
      year: 2025,
      exam_type: 'end-semester',
      question_number: '4',
      text_content: 'Compare Strict Two-Phase Locking with Timestamp Ordering for preventing cascading rollbacks.',
      extracted_topic: 'THEORY|Concurrency Control',
      marks_available: 15,
    },
  ];

  const result = matchSlidesAndQuestionsToAreas({ areas, slides, questions });

  const bcnfSlides = result.matchedSlides.filter((s) => s.area === 'BCNF & Database Normalization');
  const bcnfQs = result.matchedQuestions.filter((q) => q.area === 'BCNF & Database Normalization');
  assert.equal(bcnfSlides[0]?.slide_id, 's1');
  assert.equal(bcnfQs[0]?.question_id, 'q1');

  const tplSlides = result.matchedSlides.filter((s) => s.area === '2PL Concurrency Control');
  const tplQs = result.matchedQuestions.filter((q) => q.area === '2PL Concurrency Control');
  assert.equal(tplSlides[0]?.slide_id, 's2');
  assert.equal(tplQs[0]?.question_id, 'q2');
  assert.equal(tplQs[0]?.is_mcq, false);

  const gap = result.coverageGaps.find((g) => g.area === 'Distributed Blockchain Consensus');
  assert.ok(gap);
  assert.equal(gap.missing_slides, true);
  assert.equal(gap.missing_questions, true);
  assert.match(gap.gap_note, /not covered/i);
});

test('buildExamFocusSynthesisPrompt delimits untrusted data and parseExamFocusSynthesisJson strips AI footprints and phantom citations', () => {
  const areas = ['ACID Transactions'];
  const matchedSlides = [
    {
      area: 'ACID Transactions',
      slide_id: 's1',
      lecture_id: 'l1',
      lecture_title: 'Week 5',
      week: 5,
      slide_number: 4,
      image_url: 'https://res.cloudinary.com/demo/image/upload/s4.webp',
      snippet: 'Durability uses write-ahead logging (WAL) before commit returns.',
      score: 14,
      matched_terms: ['acid', 'transactions'],
    },
  ];
  const matchedQuestions = [
    {
      area: 'ACID Transactions',
      question_id: 'q1',
      paper_id: 'p1',
      paper_title: 'BSIT303 2024',
      year: 2024,
      exam_type: 'end-semester',
      question_number: '2',
      text_content: 'Explain how WAL preserves Durability during power loss.',
      extracted_topic: 'THEORY|Transactions',
      marks_available: 10,
      is_mcq: false,
      score: 10,
      matched_terms: ['durability'],
    },
  ];
  const coverageGaps = [
    {
      area: 'ACID Transactions',
      missing_slides: false,
      missing_questions: false,
      matched_slide_count: 1,
      matched_question_count: 1,
      total_marks: 10,
      gap_note: '',
    },
  ];

  const prompt = buildExamFocusSynthesisPrompt({
    courseCode: 'BSIT303',
    courseTitle: 'Database Management II',
    areas,
    matchedSlides,
    matchedQuestions,
    coverageGaps,
  });

  assert.ok(prompt.includes('<lecturer_areas>'));
  assert.ok(prompt.includes('<matched_slides>'));
  assert.ok(prompt.includes('<matched_past_questions>'));

  const mockLlmOutput = JSON.stringify({
    summaries: [
      {
        area: 'ACID Transactions',
        high_yield_summary:
          'Durability is pivotal—write-ahead logging (WAL) flushes redo records prior to commit [Slide 4] and [Slide 999]. In today\'s fast-paced world, delve into checkpoint intervals.',
        key_concepts: ['Write-Ahead Logging [Slide 4]', 'Atomic commit protocol [Slide 999]'],
        exam_tips: 'Sketch the WAL flush timeline for full 10 marks [Slide 4].',
      },
    ],
  });

  const parsed = parseExamFocusSynthesisJson(mockLlmOutput, {
    areas,
    matchedSlides,
    coverageGaps,
  });

  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].high_yield_summary.includes('[Slide 999]'), false);
  assert.equal(parsed[0].high_yield_summary.includes('[Slide 4]'), true);
  assert.equal(/—|delve|pivotal|fast-paced/i.test(parsed[0].high_yield_summary), false);

  const deterministic = buildDeterministicExamFocusSummary(
    areas,
    matchedSlides,
    matchedQuestions,
    coverageGaps
  );
  assert.equal(deterministic.length, 1);
  assert.ok(deterministic[0].high_yield_summary.includes('[Slide 4]'));
});

test('gap practice generator prompt, parser, and fallback enforce grounded citations and valid MCQ/THEORY structure', () => {
  const slides = [
    {
      area: 'Star Schema Modeling',
      slide_id: 's10',
      lecture_id: 'l12',
      lecture_title: 'Week 12 Data Warehousing',
      week: 12,
      slide_number: 18,
      image_url: 'https://res.cloudinary.com/demo/image/upload/s18.webp',
      snippet: 'A star schema links one central fact table holding numeric measures to denormalized dimension tables via foreign keys.',
      score: 18,
      matched_terms: ['star', 'schema'],
    },
  ];

  const prompt = buildGapPracticeQuestionsPrompt({
    area: 'Star Schema Modeling',
    courseCode: 'BSIT303',
    courseTitle: 'Database Management II',
    slides,
  });
  assert.ok(prompt.includes('<matched_slides>'));
  assert.ok(prompt.includes('[Slide 18]'));

  const mockJson = JSON.stringify({
    questions: [
      {
        type: 'MCQ',
        question: 'Which table stores numeric measurements such as sales_amount in a star schema?',
        options: ['A. Dimension table', 'B. Fact table', 'C. Staging log', 'D. Index catalog'],
        correct_answer: 'B',
        marks_available: 1,
        explanation: 'The central fact table holds numeric measures while dimension tables supply descriptive attributes [Slide 18] and [Slide 777].',
        slide_citations: [18, 777],
      },
      {
        type: 'THEORY',
        question: 'Explain the relationship between fact tables and denormalized dimension tables in a star schema.',
        options: [],
        correct_answer: 'Fact tables store foreign keys referencing dimension primary keys alongside numeric measures [Slide 18].',
        marks_available: 10,
        explanation: 'This pivotal design—explained on slide 18—reduces join depth for analytical queries [Slide 18].',
        slide_citations: [18],
      },
    ],
  });

  const parsed = parseGapPracticeQuestionsJson(mockJson, {
    area: 'Star Schema Modeling',
    validSlideNumbers: [18],
    courseTitle: 'Database Management II',
    slides,
  });

  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].explanation.includes('[Slide 777]'), false);
  assert.equal(parsed[0].explanation.includes('[Slide 18]'), true);
  assert.deepEqual(parsed[0].slide_citations, [18]);
  assert.equal(/—|pivotal/i.test(parsed[1].explanation), false);

  const fallback = buildDeterministicGapPracticeQuestions('Star Schema Modeling', slides);
  assert.ok(fallback.length >= 2);
  assert.ok(fallback.some((q) => q.type === 'THEORY'));
});

const BSIT307_GUIDE = `
RESEARCH METHODS IN INFORMATION TECHNOLOGY (BSIT307)
Level 300
EXAMINATION PREPARATION GUIDE

Structure:

Section A – 20 multiple-choice questions for 20 marks

Section B – 3 subjective questions, answer any two for 40 marks
Topics coverage:

Section A – all topics

Section B – topics coverage as below:
Week 1: Introduction to Research
1.
Research basics and planning: Be ready to explain why copying material from websites is not
research, to classify a study as a type of research, and to draft a short research plan with a focused
question, methodology, data collection and analysis.
Weeks 2&3: Literature Review, Referencing and Ethics
2.
Literature review, referencing and ethics: Revise the definition and purpose of a literature
review, the six levels of Bloom's Taxonomy as applied to writing one, and the meaning and
importance of referencing, in-text citations, reference lists and research ethics.
Weeks 4&5: Quantitative Research
3.
Survey design and sampling: Prepare how to choose and justify a probability sampling
technique, build a sampling frame, decide sample size, write closed-ended questionnaire items
(including Likert items) and control survey bias.
4.
Descriptive statistics: Practise calculating and interpreting the mean, median and range, spotting
outliers, choosing a suitable chart, and explaining why descriptive statistics alone cannot prove
cause and effect.
5.
Regression analysis: Be able to interpret multiple regression coefficients and p-values,
distinguish correlation from regression, name the assumptions to check, and explain why
regression findings do not automatically show causation.
Week 6: Qualitative Research
6.
Qualitative data collection: Know the major qualitative data collection techniques (interviews,
focus groups, observation, direct participation, document analysis) and how each helps us
understand IT-related phenomena, with IT examples.
7.
Qualitative sampling, advantages and limitations: Know the difference between purposive
and convenience sampling, and be able to explain two advantages and two limitations of
qualitative research.
Weeks 7&8: Research Proposals and System Design
8.
Critiquing a research proposal: Prepare to critique a weak research proposal and rewrite its
title, background, problem statement, objectives and methodology so they are specific, evidence-
based and achievable.
9.
Software development tools: Understand the purpose of use case diagrams, ER diagrams, data
flow diagrams and flowcharts, and be able to explain with examples how each contributes to
system design.
`;

test('parseExamBlueprint reads the BSIT307 guide as 2 sections and 9 week-mapped areas', () => {
  const blueprint = parseExamBlueprint(BSIT307_GUIDE);
  assert.ok(blueprint);

  assert.equal(blueprint.course_code, 'BSIT307');
  assert.equal(blueprint.level, '300');
  assert.equal(blueprint.sections.length, 2);
  assert.equal(blueprint.areas.length, 9);
  assert.equal(blueprint.total_marks, 60);

  const sectionA = blueprint.sections.find((section) => section.id === 'a');
  assert.ok(sectionA);
  assert.equal(sectionA.question_type, 'MCQ');
  assert.equal(sectionA.item_count, 20);
  assert.equal(sectionA.marks_per_item, 1);
  assert.equal(sectionA.total_marks, 20);
  assert.equal(sectionA.scope, 'all');

  const sectionB = blueprint.sections.find((section) => section.id === 'b');
  assert.ok(sectionB);
  assert.equal(sectionB.question_type, 'THEORY');
  assert.equal(sectionB.item_count, 3);
  assert.equal(sectionB.marks_per_item, 20);
  assert.equal(sectionB.total_marks, 40);
  assert.equal(sectionB.answer_count, 2);
  assert.equal(sectionB.scope, 'listed');

  const titles = blueprint.areas.map((area) => area.title);
  assert.deepEqual(titles, [
    'Research basics and planning',
    'Literature review, referencing and ethics',
    'Survey design and sampling',
    'Descriptive statistics',
    'Regression analysis',
    'Qualitative data collection',
    'Qualitative sampling, advantages and limitations',
    'Critiquing a research proposal',
    'Software development tools',
  ]);

  const firstArea = blueprint.areas[0];
  assert.deepEqual(firstArea.weeks, [1]);
  assert.ok(firstArea.verbs.includes('explain'));
  assert.ok(firstArea.verbs.includes('classify'));
  assert.ok(firstArea.verbs.includes('draft'));
  assert.ok(firstArea.objectives[0].includes('copying material from websites'));

  const literature = blueprint.areas.find((area) => area.title.startsWith('Literature'));
  assert.deepEqual(literature?.weeks, [2, 3]);

  const lastArea = blueprint.areas[8];
  assert.deepEqual(lastArea.weeks, [7, 8]);
  assert.ok(lastArea.verbs.includes('understand'));
  assert.ok(blueprint.notes.some((note) => /answer any 2/i.test(note)));
  assert.ok(blueprint.confidence >= 0.9);
});

test('parseExamBlueprint falls back to plain pasted topic lists without inventing sections', () => {
  const blueprint = parseExamBlueprint('1. Database Normalization\n2. ACID Transactions\n3. Two-Phase Locking');
  assert.ok(blueprint);
  assert.equal(blueprint.sections.length, 0);
  assert.equal(blueprint.areas.length, 3);
  assert.equal(blueprint.areas[0].title, 'Database Normalization');
});

test('buildDeterministicMockExam follows blueprint section counts, marks and answer rules', () => {
  const blueprint = parseExamBlueprint(BSIT307_GUIDE);
  assert.ok(blueprint);
  const mock = buildDeterministicMockExam({
    blueprint,
    courseCode: blueprint.course_code,
    courseTitle: blueprint.course_title,
    matchedSlides: [],
    now: new Date('2026-12-12T00:00:00Z'),
  });

  assert.equal(mock.sections.length, 2);
  assert.equal(mock.questions.filter((q) => q.section_id === 'a').length, 20);
  assert.equal(mock.questions.filter((q) => q.section_id === 'b').length, 3);
  assert.ok(mock.questions.filter((q) => q.section_id === 'a').every((q) => q.type === 'MCQ' && q.marks_available === 1));
  assert.ok(mock.questions.filter((q) => q.section_id === 'b').every((q) => q.type === 'THEORY' && q.marks_available === 20));
  assert.equal(mock.total_marks, 60);
});

test('computeMockSectionScores counts only the best answerable theory questions', () => {
  const blueprint = parseExamBlueprint(BSIT307_GUIDE);
  assert.ok(blueprint);
  const mock = buildDeterministicMockExam({
    blueprint,
    courseCode: blueprint.course_code,
    courseTitle: blueprint.course_title,
    matchedSlides: [],
  });

  const sectionA = mock.questions.filter((q) => q.section_id === 'a');
  const sectionB = mock.questions.filter((q) => q.section_id === 'b');
  const answers = [
    ...sectionA.map((q, index) => ({
      question_id: q.id,
      area: q.area,
      question_type: 'MCQ' as const,
      marks_available: 1,
      marks_awarded: index < 15 ? 1 : 0,
    })),
    { question_id: sectionB[0].id, area: sectionB[0].area, question_type: 'THEORY' as const, marks_available: 20, marks_awarded: 14 },
    { question_id: sectionB[1].id, area: sectionB[1].area, question_type: 'THEORY' as const, marks_available: 20, marks_awarded: 18 },
    { question_id: sectionB[2].id, area: sectionB[2].area, question_type: 'THEORY' as const, marks_available: 20, marks_awarded: 2 },
  ];

  const result = computeMockSectionScores(mock, answers);
  const sectionBScore = result.sections.find((section) => section.section_id === 'b');
  assert.ok(sectionBScore);
  assert.equal(sectionBScore.marks_available, 40);
  assert.equal(sectionBScore.marks_awarded, 32);
  assert.equal(result.score_available, 60);
  assert.equal(result.score_awarded, 47);
});

test('updateMasteryFromEvidence and computeExamReadiness are evidence based and survive pack regeneration', () => {
  const blueprint = parseExamBlueprint(BSIT307_GUIDE);
  assert.ok(blueprint);
  const firstArea = blueprint.areas[0].title;
  const secondArea = blueprint.areas[1].title;

  const first = updateMasteryFromEvidence({
    existing: [],
    evidence: [
      { area: firstArea, marks_awarded: 18, marks_available: 20 },
      { area: secondArea, marks_awarded: 6, marks_available: 20 },
    ],
    now: new Date('2026-12-12T00:00:00Z'),
  });

  const firstRecord = first.find((record) => record.area_title === firstArea);
  assert.ok(firstRecord);
  assert.equal(firstRecord.attempts, 1);
  assert.equal(firstRecord.evidence_score, 90);
  // A single strong attempt is encouraging evidence, but mastery needs a repeat proof.
  assert.equal(firstRecord.status, 'reviewing');
  assert.ok(firstRecord.next_review_at);

  const readiness = computeExamReadiness({ blueprint, records: first });
  assert.ok(readiness.percent > 0);
  assert.equal(readiness.strong_count, 1);
  assert.equal(readiness.next_best_area?.evidence, 0);

  const second = updateMasteryFromEvidence({
    existing: first,
    evidence: [{ area: firstArea, marks_awarded: 19, marks_available: 20 }],
  });
  const secondRecord = second.find((record) => record.area_title === firstArea);
  assert.ok(secondRecord);
  assert.equal(secondRecord.attempts, 2);
  assert.equal(secondRecord.status, 'mastered');
  assert.ok((secondRecord.evidence_score ?? 0) >= 90);

  // Regenerating a pack keeps mastery keyed by course + area key, not by pack id.
  const regenerated = parseExamBlueprint(BSIT307_GUIDE);
  assert.ok(regenerated);
  const rerun = computeExamReadiness({ blueprint: regenerated, records: second });
  assert.equal(rerun.areas.find((area) => area.area === firstArea)?.reviewed, true);
});

