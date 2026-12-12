"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const strict_1 = __importDefault(require("node:assert/strict"));
const pastPaperExtractor_1 = require("./pastPaperExtractor");
(0, node_test_1.describe)('pastPaperExtractor utilities', () => {
    (0, node_test_1.it)('flags upload placeholder and legacy synthetic questions while preserving real exam questions', () => {
        strict_1.default.equal((0, pastPaperExtractor_1.isSyntheticPlaceholderQuestion)({
            question_number: '1',
            text_content: 'General Examination Questions (BSIT 303 - 2026 Final Exam)\n\nThis paper was uploaded as a PDF document. You can practice with the AI Tutor on the core syllabus concepts for BSIT 303.',
            extracted_topic: 'THEORY|General Course Concepts',
        }), true);
        strict_1.default.equal((0, pastPaperExtractor_1.isSyntheticPlaceholderQuestion)({
            question_number: '1',
            text_content: 'Exam Paper (Scanned / Image Document)\n\nThis past paper was uploaded as a scanned or image document.',
            extracted_topic: 'GENERAL|Full Exam',
        }), true);
        strict_1.default.equal((0, pastPaperExtractor_1.isSyntheticPlaceholderQuestion)({
            question_number: '1',
            text_content: 'SECTION A: DATABASE DESIGN\nQUESTION 1 - ENTITY-RELATIONSHIP MODELLING (COMPULSORY)\nThe Community Professional Training Centre in Accra organises short courses...',
            extracted_topic: 'THEORY|Entity-Relationship Modelling',
        }), false);
    });
    (0, node_test_1.it)('strips synthetic questions completely when filtering database rows', () => {
        const filtered = (0, pastPaperExtractor_1.filterAuthenticQuestions)([
            {
                id: 'fake-1',
                question_number: '1',
                text_content: 'General Examination Questions (BSIT 303)\nThis paper was uploaded as a PDF document.',
                extracted_topic: 'THEORY|General Course Concepts',
            },
        ]);
        strict_1.default.equal(filtered.length, 0);
    });
    (0, node_test_1.it)('parses JSON arrays, { questions } objects, and recovers from truncated JSON output', () => {
        const wrapped = (0, pastPaperExtractor_1.parseExtractedQuestionsPayload)(`\`\`\`json
    {"questions":[{"question_number":"1","question_type":"theory","text_content":"Explain 3NF with examples.","extracted_topic":"Database Normalization","marks_available":20}]}
    \`\`\``);
        strict_1.default.equal(wrapped.length, 1);
        strict_1.default.equal(wrapped[0].extracted_topic, 'THEORY|Database Normalization');
        strict_1.default.equal(wrapped[0].marks_available, 20);
        // Truncated array mid-2nd object should recover the 1st complete question
        const truncated = (0, pastPaperExtractor_1.parseExtractedQuestionsPayload)(`[
      {"question_number":"1","text_content":"What is a foreign key?\\nA. Primary key\\nB. Referential link\\nC. Index\\nD. View","extracted_topic":"MCQ|Keys","marks_available":1},
      {"question_number":"2","text_content":"Describe BCNF...`);
        strict_1.default.equal(truncated.length, 1);
        strict_1.default.equal(truncated[0].question_number, '1');
        strict_1.default.equal(truncated[0].question_type, 'mcq');
    });
    (0, node_test_1.it)('merges multi-page extraction chunks cleanly without duplicating overlapping questions', () => {
        const merged = (0, pastPaperExtractor_1.mergeExtractedQuestionChunks)([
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
                    text_content: 'Describe ER modelling for Community Centre. Include cardinalities, weak entities, and primary keys.',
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
        strict_1.default.equal(merged.length, 2);
        strict_1.default.match(merged[0].text_content, /cardinalities/);
        strict_1.default.equal(merged[1].question_number, '2');
    });
    (0, node_test_1.it)('builds Cloudinary rasterization URLs for image-type PDFs and rejects raw/upload URLs', () => {
        const urls = (0, pastPaperExtractor_1.buildCloudinaryPageImageUrls)('https://res.cloudinary.com/dtauhhlve/image/upload/v1700000000/unistudy_past_papers/bsit303.pdf', 7);
        strict_1.default.equal(urls.length > 0, true);
        strict_1.default.match(urls[0], /\/image\/upload\/.*pg_7.*\/.*\.jpg$/);
        const rawUrls = (0, pastPaperExtractor_1.buildCloudinaryPageImageUrls)('https://res.cloudinary.com/dtauhhlve/raw/upload/v1700000000/unistudy_past_papers/bsit303.pdf', 1);
        strict_1.default.deepEqual(rawUrls, []);
    });
});
