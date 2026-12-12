"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isSyntheticPlaceholderQuestion = isSyntheticPlaceholderQuestion;
exports.filterAuthenticQuestions = filterAuthenticQuestions;
exports.parseExtractedQuestionsPayload = parseExtractedQuestionsPayload;
exports.mergeExtractedQuestionChunks = mergeExtractedQuestionChunks;
exports.buildCloudinaryPageImageUrls = buildCloudinaryPageImageUrls;
const SYNTHETIC_TOPICS = new Set([
    'MCQ|System Architecture',
    'THEORY|General Syllabus Examination',
    'MCQ|Core Topic',
    'THEORY|Advanced Topic',
    'THEORY|General Course Concepts',
    'GENERAL|Full Exam',
]);
const SYNTHETIC_TEXT_MARKERS = [
    'This paper was uploaded as a PDF document.',
    'General Examination Questions (',
    'This past paper was uploaded as a scanned or image document.',
    'Comprehensive Syllabus Examination for',
    'In the study of BCPC201',
    'Define the fundamental principles and models covered in',
];
/**
 * Detects legacy synthetic / upload-fallback placeholder questions so they are never
 * cached as authentic extracted exam questions.
 */
function isSyntheticPlaceholderQuestion(question) {
    const topic = String(question?.extracted_topic || '').trim();
    const text = String(question?.text_content || question?.question || '').trim();
    if (topic && SYNTHETIC_TOPICS.has(topic)) {
        return true;
    }
    if (text && SYNTHETIC_TEXT_MARKERS.some((marker) => text.includes(marker))) {
        return true;
    }
    return false;
}
/**
 * Filters out any synthetic placeholder rows from a stored question list.
 */
function filterAuthenticQuestions(questions) {
    if (!Array.isArray(questions) || questions.length === 0)
        return [];
    return questions.filter((q) => !isSyntheticPlaceholderQuestion(q));
}
function normalizeQuestionItem(raw, fallbackIndex) {
    if (!raw || typeof raw !== 'object')
        return null;
    const textContent = String(raw.text_content || raw.question || '').trim();
    if (!textContent || textContent.length < 4)
        return null;
    if (isSyntheticPlaceholderQuestion({
        extracted_topic: raw.extracted_topic,
        text_content: textContent,
    })) {
        return null;
    }
    const rawType = String(raw.question_type || '').trim().toLowerCase();
    const hasMcqOptions = /(?:^|\n)[ \t]*[A-Ea-e][.)][ \t]+\S/m.test(textContent);
    const rawTopic = String(raw.extracted_topic || '').trim();
    const isMcq = rawType === 'mcq' ||
        rawTopic.toUpperCase().startsWith('MCQ|') ||
        (!rawType && hasMcqOptions);
    const cleanTopicBody = rawTopic
        .replace(/^(MCQ|THEORY|GENERAL|ESSAY|SHORT_ANSWER)\|/i, '')
        .trim();
    const normalizedTopic = `${isMcq ? 'MCQ' : 'THEORY'}|${cleanTopicBody || (isMcq ? 'Multiple Choice' : 'Structured Problem')}`;
    const parsedMarks = Number(raw.marks_available);
    const marks = Number.isFinite(parsedMarks) && parsedMarks >= 0
        ? Math.round(parsedMarks)
        : isMcq
            ? 1
            : 20;
    return {
        question_number: String(raw.question_number || fallbackIndex + 1).trim(),
        question_type: isMcq ? 'mcq' : 'theory',
        text_content: textContent,
        extracted_topic: normalizedTopic,
        marks_available: marks,
    };
}
/**
 * Recovers individual complete JSON objects from a truncated array payload so multi-page
 * or 50-MCQ responses that hit token limits still preserve all completed questions.
 */
function extractObjectsFromTruncatedArray(jsonFragment) {
    const recovered = [];
    let inString = false;
    let escapeNext = false;
    let depth = 0;
    let objStart = -1;
    for (let i = 0; i < jsonFragment.length; i += 1) {
        const ch = jsonFragment[i];
        if (escapeNext) {
            escapeNext = false;
            continue;
        }
        if (ch === '\\' && inString) {
            escapeNext = true;
            continue;
        }
        if (ch === '"') {
            inString = !inString;
            continue;
        }
        if (inString)
            continue;
        if (ch === '{') {
            if (depth === 0) {
                objStart = i;
            }
            depth += 1;
        }
        else if (ch === '}') {
            depth -= 1;
            if (depth === 0 && objStart !== -1) {
                const slice = jsonFragment.slice(objStart, i + 1);
                try {
                    const parsedObj = JSON.parse(slice);
                    if (parsedObj && typeof parsedObj === 'object' && ('text_content' in parsedObj || 'question' in parsedObj)) {
                        recovered.push(parsedObj);
                    }
                }
                catch {
                    // Ignore malformed partial object
                }
                objStart = -1;
            }
        }
    }
    return recovered;
}
/**
 * Parses LLM JSON extraction responses in either `[...]` or `{ "questions": [...] }` format,
 * including partial recovery if an array was truncated before closing.
 */
function parseExtractedQuestionsPayload(rawResponse) {
    if (!rawResponse || typeof rawResponse !== 'string')
        return [];
    const clean = rawResponse
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
    let rawItems = [];
    // 1. Try direct object/array JSON parsing first
    const firstBrace = clean.indexOf('{');
    const firstBracket = clean.indexOf('[');
    const tryDirectParse = (candidate) => {
        try {
            const parsed = JSON.parse(candidate);
            if (Array.isArray(parsed))
                return parsed;
            if (parsed && Array.isArray(parsed.questions))
                return parsed.questions;
        }
        catch {
            // Fall through to recovery
        }
        return null;
    };
    const direct = tryDirectParse(clean);
    if (direct) {
        rawItems = direct;
    }
    else {
        // 2. Try bounded substring `{...}` or `[...]`
        if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
            const lastBracket = clean.lastIndexOf(']');
            if (lastBracket > firstBracket) {
                rawItems = tryDirectParse(clean.slice(firstBracket, lastBracket + 1)) || [];
            }
            if (rawItems.length === 0) {
                rawItems = extractObjectsFromTruncatedArray(clean.slice(firstBracket));
            }
        }
        else if (firstBrace !== -1) {
            const lastBrace = clean.lastIndexOf('}');
            if (lastBrace > firstBrace) {
                rawItems = tryDirectParse(clean.slice(firstBrace, lastBrace + 1)) || [];
            }
            if (rawItems.length === 0) {
                const arrStart = clean.indexOf('[', firstBrace);
                if (arrStart !== -1) {
                    rawItems = extractObjectsFromTruncatedArray(clean.slice(arrStart));
                }
            }
        }
    }
    const normalized = [];
    for (let i = 0; i < rawItems.length; i += 1) {
        const item = normalizeQuestionItem(rawItems[i], i);
        if (item)
            normalized.push(item);
    }
    return normalized;
}
function normalizeTextForCompare(text) {
    return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}
/**
 * Merges multi-page extraction batches cleanly without duplicating questions that
 * appear across chunk boundaries, preferring the longer/more complete text when matched.
 */
function mergeExtractedQuestionChunks(chunks) {
    const byNumber = new Map();
    const byFullText = new Set();
    const ordered = [];
    for (const chunk of chunks) {
        if (!Array.isArray(chunk))
            continue;
        for (const q of chunk) {
            const incomingFull = normalizeTextForCompare(q.text_content);
            const numKey = q.question_number.toLowerCase().replace(/\s+/g, ' ').trim();
            const exactComposite = `${numKey}::${incomingFull}`;
            if (byFullText.has(exactComposite))
                continue;
            const existingByNum = byNumber.get(numKey);
            if (existingByNum) {
                const existingFull = normalizeTextForCompare(existingByNum.text_content);
                const prefixLen = Math.min(20, existingFull.length, incomingFull.length);
                const sharesPrefix = prefixLen >= 12 &&
                    incomingFull.slice(0, prefixLen) === existingFull.slice(0, prefixLen);
                if (sharesPrefix) {
                    if (q.text_content.length > existingByNum.text_content.length) {
                        const idx = ordered.indexOf(existingByNum);
                        if (idx !== -1)
                            ordered[idx] = q;
                        byNumber.set(numKey, q);
                        byFullText.add(exactComposite);
                    }
                    continue;
                }
            }
            byFullText.add(exactComposite);
            if (!existingByNum) {
                byNumber.set(numKey, q);
            }
            ordered.push(q);
        }
    }
    return ordered;
}
/**
 * Builds high-resolution Cloudinary JPEG rasterization URLs for a given PDF page number.
 * Cloudinary only supports page transforms (`pg_N`) on `image/upload` PDFs — `/raw/upload/`
 * URLs cannot be rasterized directly and return `[]`.
 */
function buildCloudinaryPageImageUrls(pdfUrl, pageNumber) {
    if (!pdfUrl || !pdfUrl.includes('res.cloudinary.com') || pageNumber < 1) {
        return [];
    }
    if (pdfUrl.includes('/raw/upload/')) {
        return [];
    }
    if (!pdfUrl.includes('/upload/')) {
        return [];
    }
    const withJpgExt = pdfUrl.replace(/\.[^./\\?#]+(?=[?#]|$)/i, '.jpg');
    const jpgUrl = withJpgExt.endsWith('.jpg') ? withJpgExt : `${withJpgExt}.jpg`;
    return [
        jpgUrl.replace('/upload/', `/upload/w_1600,q_85,f_jpg,pg_${pageNumber}/`),
        jpgUrl.replace('/upload/', `/upload/pg_${pageNumber},f_jpg/`),
    ];
}
