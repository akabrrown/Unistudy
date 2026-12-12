import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isSyntheticPlaceholderQuestion,
  filterAuthenticQuestions,
  parseExtractedQuestionsPayload,
  mergeExtractedQuestionChunks,
  buildCloudinaryPageImageUrls,
} from './pastPaperExtractor';

describe('pastPaperExtractor utilities', () => {
  it('flags upload placeholder and legacy synthetic questions while preserving real exam questions', () => {
    assert.equal(
      isSyntheticPlaceholderQuestion({
        question_number: '1',
        text_content:
          'General Examination Questions (BSIT 303 - 2026 Final Exam)\n\nThis paper was uploaded as a PDF document. You can practice with the AI Tutor on the core syllabus concepts for BSIT 303.',
        extracted_topic: 'THEORY|General Course Concepts',
      }),
      true
    );

    assert.equal(
      isSyntheticPlaceholderQuestion({
        question_number: '1',
        text_content:
          'Exam Paper (Scanned / Image Document)\n\nThis past paper was uploaded as a scanned or image document.',
        extracted_topic: 'GENERAL|Full Exam',
      }),
      true
    );

    assert.equal(
      isSyntheticPlaceholderQuestion({
        question_number: '1',
        text_content:
          'SECTION A: DATABASE DESIGN\nQUESTION 1 - ENTITY-RELATIONSHIP MODELLING (COMPULSORY)\nThe Community Professional Training Centre in Accra organises short courses...',
        extracted_topic: 'THEORY|Entity-Relationship Modelling',
      }),
      false
    );
  });

  it('strips synthetic questions completely when filtering database rows', () => {
    const filtered = filterAuthenticQuestions([
      {
        id: 'fake-1',
        question_number: '1',
        text_content: 'General Examination Questions (BSIT 303)\nThis paper was uploaded as a PDF document.',
        extracted_topic: 'THEORY|General Course Concepts',
      },
    ]);
    assert.equal(filtered.length, 0);
  });

  it('parses JSON arrays, { questions } objects, and recovers from truncated JSON output', () => {
    const wrapped = parseExtractedQuestionsPayload(`\`\`\`json
    {"questions":[{"question_number":"1","question_type":"theory","text_content":"Explain 3NF with examples.","extracted_topic":"Database Normalization","marks_available":20}]}
    \`\`\``);
    assert.equal(wrapped.length, 1);
    assert.equal(wrapped[0].extracted_topic, 'THEORY|Database Normalization');
    assert.equal(wrapped[0].marks_available, 20);

    // Truncated array mid-2nd object should recover the 1st complete question
    const truncated = parseExtractedQuestionsPayload(`[
      {"question_number":"1","text_content":"What is a foreign key?\\nA. Primary key\\nB. Referential link\\nC. Index\\nD. View","extracted_topic":"MCQ|Keys","marks_available":1},
      {"question_number":"2","text_content":"Describe BCNF...`);
    assert.equal(truncated.length, 1);
    assert.equal(truncated[0].question_number, '1');
    assert.equal(truncated[0].question_type, 'mcq');
  });

  it('merges multi-page extraction chunks cleanly without duplicating overlapping questions', () => {
    const merged = mergeExtractedQuestionChunks([
      [
        {
          question_number: '1',
          question_type: 'theory',
          text_content: 'Describe ER modelling for Community Centre.',
          extracted_topic: 'THEORY|ER Modelling',
          marks_available: 20,
        },
      ],
      [
        {
          question_number: '1',
          question_type: 'theory',
          text_content:
            'Describe ER modelling for Community Centre. Include cardinalities, weak entities, and primary keys.',
          extracted_topic: 'THEORY|ER Modelling',
          marks_available: 20,
        },
        {
          question_number: '2',
          question_type: 'theory',
          text_content: 'Normalize the training centre table to 3NF.',
          extracted_topic: 'THEORY|Normalization',
          marks_available: 20,
        },
      ],
    ]);

    assert.equal(merged.length, 2);
    assert.match(merged[0].text_content, /cardinalities/);
    assert.equal(merged[1].question_number, '2');
  });

  it('builds Cloudinary rasterization URLs for image-type PDFs and rejects raw/upload URLs', () => {
    const urls = buildCloudinaryPageImageUrls(
      'https://res.cloudinary.com/dtauhhlve/image/upload/v1700000000/unistudy_past_papers/bsit303.pdf',
      7
    );
    assert.equal(urls.length > 0, true);
    assert.match(urls[0], /\/image\/upload\/.*pg_7.*\/.*\.jpg$/);

    const rawUrls = buildCloudinaryPageImageUrls(
      'https://res.cloudinary.com/dtauhhlve/raw/upload/v1700000000/unistudy_past_papers/bsit303.pdf',
      1
    );
    assert.deepEqual(rawUrls, []);
  });
});
