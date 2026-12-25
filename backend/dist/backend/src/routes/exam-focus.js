"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.verifyCourseOwnership = verifyCourseOwnership;
const crypto_1 = require("crypto");
const express_1 = require("express");
const multer_1 = __importDefault(require("multer"));
const pdf_parse_1 = __importDefault(require("pdf-parse"));
const zod_1 = require("zod");
const generative_ai_1 = require("@google/generative-ai");
const auth_1 = require("../middleware/auth");
const expensiveGuard_1 = require("../middleware/expensiveGuard");
const quota_1 = require("../lib/ai/quota");
const safeGroq_1 = require("../lib/ai/safeGroq");
const supabase_1 = require("../lib/supabase");
const courseQuestionBanks_1 = require("../services/courseQuestionBanks");
const slideDedupe_1 = require("../../../shared/lib/slideDedupe");
const cpuOptimization_1 = require("../../../shared/lib/cpuOptimization");
const aiModels_1 = require("../../../shared/constants/aiModels");
const examFocus_1 = require("../../../shared/lib/examFocus");
const pastPaperGrader_1 = require("../../../shared/lib/pastPaperGrader");
const router = (0, express_1.Router)();
router.use(auth_1.authenticateUser);
router.use((0, expensiveGuard_1.deduplicateInFlightRequests)({ methods: ['GET', 'POST'] }));
const upload = (0, multer_1.default)({
    storage: multer_1.default.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
});
const ALLOWED_EXTRACT_MIMES = new Set([
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'image/gif',
    'application/pdf',
]);
const coursePacksCache = new cpuOptimization_1.TTLCache(15_000, 300);
const ephemeralPackStore = new cpuOptimization_1.TTLCache(24 * 60 * 60 * 1000, 200);
const MasteryEvidenceSchema = zod_1.z.object({
    area: zod_1.z.string().trim().min(1).max(240),
    marks_awarded: zod_1.z.number().finite().min(0),
    marks_available: zod_1.z.number().finite().min(0),
    graded: zod_1.z.boolean().optional(),
});
const MasteryUpdateSchema = zod_1.z.object({
    courseId: zod_1.z.string().uuid(),
    evidence: zod_1.z.array(MasteryEvidenceSchema).max(200).optional(),
    areaTitle: zod_1.z.string().trim().min(1).max(240).optional(),
    manualStatus: zod_1.z.enum(['unstudied', 'reviewing', 'mastered']).optional(),
});
const MockGenerateSchema = zod_1.z.object({
    courseId: zod_1.z.string().uuid().optional(),
});
const MockGradeSchema = zod_1.z.object({
    attemptId: zod_1.z.string().uuid(),
    answers: zod_1.z
        .array(zod_1.z.object({
        question_id: zod_1.z.string().trim().min(1).max(120),
        answer: zod_1.z.string().max(20000).default(''),
    }))
        .max(200),
});
function isMissingTableError(error) {
    const code = String(error?.code || '');
    const msg = String(error?.message || '').toLowerCase();
    const knownTables = ['exam_focus_packs', 'exam_area_mastery', 'exam_mock_attempts'];
    return (code === '42P01' ||
        code === 'PGRST205' ||
        (knownTables.some((table) => msg.includes(table)) &&
            (msg.includes('does not exist') || msg.includes('schema cache'))));
}
function normalizeCode(value) {
    return String(value || '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
}
function toMasteryRecord(row) {
    return {
        area_key: String(row.area_key || (0, examFocus_1.normalizeAreaKey)(row.area_title || '')),
        area_title: String(row.area_title || row.area_key || 'Exam area'),
        status: row.status === 'mastered' || row.status === 'reviewing' ? row.status : 'unstudied',
        evidence_score: Number(row.evidence_score) || 0,
        attempts: Number(row.attempts) || 0,
        marks_awarded: Number(row.marks_awarded) || 0,
        marks_available: Number(row.marks_available) || 0,
        ease_factor: Number(row.ease_factor) || 2.5,
        interval_days: Number(row.interval_days) || 0,
        repetitions: Number(row.repetitions) || 0,
        last_reviewed_at: row.last_reviewed_at || null,
        next_review_at: row.next_review_at || null,
    };
}
function masteryToRow(userId, courseId, record) {
    return {
        user_id: userId,
        course_id: courseId,
        area_key: record.area_key,
        area_title: record.area_title,
        status: record.status,
        evidence_score: record.evidence_score,
        attempts: record.attempts,
        marks_awarded: record.marks_awarded,
        marks_available: record.marks_available,
        ease_factor: record.ease_factor,
        interval_days: record.interval_days,
        repetitions: record.repetitions,
        last_reviewed_at: record.last_reviewed_at,
        next_review_at: record.next_review_at,
        updated_at: new Date().toISOString(),
    };
}
async function loadMasteryRecords(userId, courseId) {
    try {
        const { data, error } = await supabase_1.supabaseAdmin
            .from('exam_area_mastery')
            .select('*')
            .eq('user_id', userId)
            .eq('course_id', courseId)
            .order('area_title', { ascending: true });
        if (error) {
            if (!isMissingTableError(error)) {
                console.warn('[ExamFocus] Mastery load notice:', error.message);
            }
            return [];
        }
        return (data || []).map(toMasteryRecord);
    }
    catch {
        return [];
    }
}
async function saveMasteryRecords(userId, courseId, records) {
    if (records.length === 0)
        return;
    const rows = records.map((record) => masteryToRow(userId, courseId, record));
    const { error } = await supabase_1.supabaseAdmin
        .from('exam_area_mastery')
        .upsert(rows, { onConflict: 'user_id,course_id,area_key' });
    if (error && !isMissingTableError(error)) {
        console.warn('[ExamFocus] Mastery save notice:', error.message);
    }
}
async function resolvePackBlueprint(pack) {
    if (!pack)
        return null;
    if (pack.blueprint) {
        try {
            return (0, examFocus_1.normalizeExamBlueprint)(pack.blueprint);
        }
        catch {
            // Fall through to re-deriving from the raw input.
        }
    }
    if (pack.raw_areas_input) {
        return (0, examFocus_1.parseExamBlueprint)(pack.raw_areas_input);
    }
    return null;
}
async function latestCourseBlueprint(courseId, userId) {
    try {
        const { data } = await supabase_1.supabaseAdmin
            .from('exam_focus_packs')
            .select('blueprint, raw_areas_input')
            .eq('user_id', userId)
            .eq('course_id', courseId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
        if (!data)
            return null;
        return resolvePackBlueprint(data);
    }
    catch {
        return null;
    }
}
function manualStatusMap(records) {
    const manual = {};
    for (const record of records) {
        if (record.attempts === 0) {
            manual[record.area_title] = record.status;
        }
    }
    return manual;
}
function extractChoiceLetter(value) {
    const clean = String(value || '').trim();
    if (!clean)
        return '';
    if (/^[A-E]$/i.test(clean))
        return clean.toUpperCase();
    const match = clean.match(/(?:^|[\s(])([A-E])[.)\s]/i) || clean.match(/^([A-E])/i);
    return match ? match[1].toUpperCase() : '';
}
/**
 * Transparent fallback when theory grading AI is unavailable. It is clearly
 * labelled as an estimate in the feedback so students never see it as a real grade.
 */
function heuristicTheoryGrade(studentAnswer, expectedAnswer, marksAvailable) {
    const answer = String(studentAnswer || '').trim();
    if (!answer)
        return 0;
    const expectedWords = new Set((String(expectedAnswer || '').toLowerCase().match(/[a-z]{4,}/g) || []).slice(0, 40));
    const answerWords = new Set(answer.toLowerCase().match(/[a-z]{4,}/g) || []);
    let overlap = 0;
    for (const word of expectedWords) {
        if (answerWords.has(word))
            overlap += 1;
    }
    const coverage = expectedWords.size > 0 ? overlap / expectedWords.size : 0;
    const lengthFactor = Math.min(1, answer.split(/\s+/).length / 80);
    const percentage = Math.min(1, coverage * 0.7 + lengthFactor * 0.3);
    return Math.round(marksAvailable * percentage * 2) / 2;
}
async function gradeMockTheoryAnswers(params) {
    const graded = new Map();
    if (params.answers.length === 0)
        return graded;
    try {
        const prompt = (0, pastPaperGrader_1.buildPastPaperBatchPrompt)(params.answers, false);
        const raw = await generateJsonWithGeminiOrFallback(prompt, 0.1, 8000);
        if (!raw)
            return graded;
        const parsed = (0, pastPaperGrader_1.normalizeBatchGradingResults)(params.answers, (0, pastPaperGrader_1.parsePastPaperJsonResults)(raw));
        for (const item of parsed.results) {
            graded.set(item.id, {
                marks_awarded: item.marks_awarded,
                feedback: item.feedback,
                model_answer: item.model_answer,
            });
        }
    }
    catch (err) {
        console.warn('[ExamFocus] Mock theory grading notice:', err?.message || err);
    }
    return graded;
}
async function generateJsonWithGeminiOrFallback(prompt, temperature, maxTokens = 2400) {
    const geminiKey = process.env.GEMINI_API_KEY;
    if (geminiKey) {
        const genAI = new generative_ai_1.GoogleGenerativeAI(geminiKey);
        for (const modelName of aiModels_1.GEMINI_CANDIDATE_MODELS) {
            try {
                const model = genAI.getGenerativeModel({
                    model: modelName,
                    generationConfig: {
                        temperature,
                        responseMimeType: 'application/json',
                    },
                });
                const response = await model.generateContent(prompt);
                const text = response.response.text();
                if (text && text.trim())
                    return text;
            }
            catch (err) {
                const status = err?.status;
                const msg = String(err?.message || '').toLowerCase();
                if (status === 400 || msg.includes('api_key_invalid'))
                    break;
            }
        }
    }
    try {
        const groqOut = await (0, safeGroq_1.chatCompletionWithFallback)({
            messages: [
                {
                    role: 'system',
                    content: 'You are a strictly source-grounded academic assistant. Return only valid JSON.',
                },
                { role: 'user', content: prompt },
            ],
            response_format: { type: 'json_object' },
            temperature,
            max_tokens: maxTokens,
        });
        if (groqOut && groqOut.trim())
            return groqOut;
    }
    catch (err) {
        console.warn('[ExamFocus] AI generation fallback used:', err?.message || err);
    }
    return null;
}
async function verifyCourseOwnership(userId, courseId) {
    if (!userId || !courseId)
        return null;
    // 1. Direct ownership check: courses where id = courseId AND user_id = userId
    const { data: directCourse, error: directErr } = await supabase_1.supabaseAdmin
        .from('courses')
        .select('id, user_id, course_code, title, colour')
        .eq('id', courseId)
        .eq('user_id', userId)
        .maybeSingle();
    if (!directErr && directCourse) {
        return directCourse;
    }
    // 2. Cross-reference check:
    // If the courseId provided was from a shared bank paper, another user's course clone, or a shared catalogue course,
    // find that course's course_code and match against the requesting user's own courses.
    const { data: refCourse } = await supabase_1.supabaseAdmin
        .from('courses')
        .select('id, course_code, title')
        .eq('id', courseId)
        .maybeSingle();
    const codeToMatch = (refCourse?.course_code || refCourse?.title || '').trim();
    if (codeToMatch) {
        const { data: userMatchingCourse } = await supabase_1.supabaseAdmin
            .from('courses')
            .select('id, user_id, course_code, title, colour')
            .eq('user_id', userId)
            .ilike('course_code', codeToMatch)
            .maybeSingle();
        if (userMatchingCourse) {
            return userMatchingCourse;
        }
    }
    // 3. Fallback: if courseId was passed as a raw course_code string (e.g. "BCPC201")
    const { data: codeOnlyCourse } = await supabase_1.supabaseAdmin
        .from('courses')
        .select('id, user_id, course_code, title, colour')
        .eq('user_id', userId)
        .ilike('course_code', courseId.trim())
        .maybeSingle();
    if (codeOnlyCourse) {
        return codeOnlyCourse;
    }
    return null;
}
async function scrapeCourseContent(userId, course) {
    const [profileRes, lecturesRes] = await Promise.all([
        supabase_1.supabaseAdmin
            .from('profiles')
            .select('institution_id')
            .eq('id', userId)
            .maybeSingle(),
        supabase_1.supabaseAdmin
            .from('lectures')
            .select('id, title, week')
            .eq('course_id', course.id)
            .order('week', { ascending: true }),
    ]);
    const institutionId = profileRes.data?.institution_id || null;
    try {
        await (0, courseQuestionBanks_1.ensurePastPapersForUserCourses)(userId, [course], institutionId);
    }
    catch (seedErr) {
        console.warn('[ExamFocus] Could not auto-ensure past papers:', seedErr);
    }
    const validLectures = (lecturesRes.data || []).filter((l) => l?.id && !String(l.title || '').startsWith('[FAILED'));
    const lectureIds = validLectures.map((l) => l.id);
    const lectureMetaMap = new Map();
    for (const lec of validLectures) {
        lectureMetaMap.set(lec.id, {
            title: lec.title || 'Lecture Deck',
            week: typeof lec.week === 'number' ? lec.week : null,
        });
    }
    const targetCode = normalizeCode(course.course_code || course.title);
    const paperOrFilters = [`course_id.eq.${course.id}`, `user_id.eq.${userId}`];
    if (course.course_code) {
        const rawCode = course.course_code.trim();
        paperOrFilters.push(`course_code.ilike.%${rawCode}%`);
        paperOrFilters.push(`normalized_course_code.ilike.%${rawCode}%`);
    }
    const [slidesRes, papersRes] = await Promise.all([
        lectureIds.length > 0
            ? supabase_1.supabaseAdmin
                .from('slides')
                .select('id, lecture_id, slide_number, image_url, raw_text, explanation')
                .in('lecture_id', lectureIds)
                .order('slide_number', { ascending: true })
            : Promise.resolve({ data: [], error: null }),
        supabase_1.supabaseAdmin
            .from('past_papers')
            .select('id, title, year, exam_type, course_id, course_code, normalized_course_code, past_paper_questions(id, question_number, text_content, extracted_topic, marks_available)')
            .or(paperOrFilters.join(','))
            .order('year', { ascending: false }),
    ]);
    // Group and dedupe slides per lecture so duplicate DB rows do not inflate score
    const slidesByLecture = new Map();
    for (const row of slidesRes.data || []) {
        const arr = slidesByLecture.get(row.lecture_id) || [];
        arr.push(row);
        slidesByLecture.set(row.lecture_id, arr);
    }
    const MAX_EXAM_FOCUS_SLIDES = 400;
    const MAX_SLIDE_TEXT_CHARS = 4000;
    const scrapedSlides = [];
    for (const [lectureId, rows] of slidesByLecture.entries()) {
        const meta = lectureMetaMap.get(lectureId);
        const deduped = (0, slideDedupe_1.dedupeSlidesByNumber)(rows);
        for (const s of deduped) {
            if (scrapedSlides.length >= MAX_EXAM_FOCUS_SLIDES)
                break;
            scrapedSlides.push({
                slide_id: String(s.id),
                lecture_id: lectureId,
                lecture_title: meta?.title || 'Lecture Deck',
                week: meta?.week ?? null,
                slide_number: Number(s.slide_number || 1),
                image_url: String(s.image_url || ''),
                raw_text: String(s.raw_text || '').slice(0, MAX_SLIDE_TEXT_CHARS),
                explanation: String(s.explanation || '').slice(0, MAX_SLIDE_TEXT_CHARS),
            });
        }
        if (scrapedSlides.length >= MAX_EXAM_FOCUS_SLIDES)
            break;
    }
    const scrapedQuestions = [];
    for (const paper of papersRes.data || []) {
        const pCode = normalizeCode(paper.normalized_course_code || paper.course_code);
        const belongsToCourse = paper.course_id === course.id ||
            (targetCode &&
                pCode &&
                (pCode === targetCode || pCode.includes(targetCode) || targetCode.includes(pCode)));
        if (!belongsToCourse)
            continue;
        for (const q of paper.past_paper_questions || []) {
            if (!q?.id || !q?.text_content)
                continue;
            scrapedQuestions.push({
                question_id: String(q.id),
                paper_id: String(paper.id),
                paper_title: paper.title || `${course.course_code || 'Course'} ${paper.year || ''}`.trim(),
                year: typeof paper.year === 'number' ? paper.year : null,
                exam_type: paper.exam_type || null,
                question_number: String(q.question_number || '1'),
                text_content: String(q.text_content),
                extracted_topic: q.extracted_topic || '',
                marks_available: typeof q.marks_available === 'number' ? q.marks_available : 1,
            });
        }
    }
    return { slides: scrapedSlides, questions: scrapedQuestions };
}
async function synthesizePackSummary(userId, course, areas, matchedSlides, matchedQuestions, coverageGaps) {
    const deterministic = (0, examFocus_1.buildDeterministicExamFocusSummary)(areas, matchedSlides, matchedQuestions, coverageGaps);
    try {
        const quota = await (0, quota_1.checkUserQuota)(userId, 'exam_focus', 'default');
        if (!quota.allowed) {
            return { summaries: deterministic, aiUsed: false };
        }
        const prompt = (0, examFocus_1.buildExamFocusSynthesisPrompt)({
            courseCode: course.course_code || 'COURSE',
            courseTitle: course.title,
            areas,
            matchedSlides,
            matchedQuestions,
            coverageGaps,
        });
        const raw = await generateJsonWithGeminiOrFallback(prompt, 0.15);
        if (!raw) {
            return { summaries: deterministic, aiUsed: false };
        }
        const parsed = (0, examFocus_1.parseExamFocusSynthesisJson)(raw, {
            areas,
            matchedSlides,
            matchedQuestions,
            coverageGaps,
        });
        void (0, quota_1.consumeUserQuota)(userId, 'exam_focus', 'default').catch(() => { });
        return { summaries: parsed, aiUsed: true };
    }
    catch {
        return { summaries: deterministic, aiUsed: false };
    }
}
/**
 * POST /api/exam-focus/extract-areas
 * Extracts lecturer exam focus topics from an uploaded image screenshot (Vision OCR temp 0.1) or PDF.
 */
router.post('/extract-areas', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 10, maxConcurrent: 2 }), upload.single('file'), async (req, res) => {
    try {
        const file = req.file;
        if (!file) {
            return res.status(400).json({ error: 'Please upload a syllabus image or PDF file.' });
        }
        if (!ALLOWED_EXTRACT_MIMES.has(file.mimetype)) {
            return res.status(400).json({
                error: 'Unsupported file format. Upload a PNG, JPG, WebP image, or PDF document.',
            });
        }
        // 1. Free PDF selectable text extraction first (0 AI tokens)
        if (file.mimetype === 'application/pdf') {
            try {
                const parsedPdf = await (0, pdf_parse_1.default)(file.buffer);
                const pdfText = parsedPdf.text || '';
                const textAreas = (0, examFocus_1.parseLecturerAreasInput)(pdfText);
                if (textAreas.length > 0) {
                    const blueprint = (0, examFocus_1.parseExamBlueprint)(pdfText);
                    const areas = blueprint && blueprint.areas.length > 0
                        ? blueprint.areas.map((area) => area.title)
                        : textAreas;
                    return res.json({
                        rawText: pdfText.trim(),
                        areas,
                        blueprint,
                        source: 'pdf_text',
                    });
                }
            }
            catch {
                // Fall through to Vision OCR on scanned image-only PDFs
            }
        }
        // 2. Vision OCR extraction at low temperature (0.1)
        const quota = await (0, quota_1.checkUserQuota)(req.user.id, 'handwriting_scan', 'default');
        if (!quota.allowed) {
            return res.status(403).json({
                error: 'quota_exceeded',
                message: 'Daily OCR quota or wallet balance reached. Paste or type the topics directly instead.',
            });
        }
        const ocrPrompt = (0, examFocus_1.buildAreasOcrPrompt)();
        const base64Data = file.buffer.toString('base64');
        let extractedText = '';
        if (!extractedText && process.env.MISTRAL_API_KEY && file.mimetype.startsWith('image/')) {
            for (const modelName of aiModels_1.MISTRAL_VISION_MODELS) {
                try {
                    const mRes = await fetch('https://api.mistral.ai/v1/chat/completions', {
                        method: 'POST',
                        signal: AbortSignal.timeout(10000),
                        headers: {
                            Authorization: `Bearer ${process.env.MISTRAL_API_KEY}`,
                            'Content-Type': 'application/json',
                        },
                        body: JSON.stringify({
                            model: modelName,
                            temperature: 0.1,
                            max_tokens: 1500,
                            messages: [
                                {
                                    role: 'user',
                                    content: [
                                        { type: 'text', text: ocrPrompt },
                                        {
                                            type: 'image_url',
                                            image_url: `data:${file.mimetype};base64,${base64Data}`,
                                        },
                                    ],
                                },
                            ],
                        }),
                    });
                    if (mRes.ok) {
                        const json = await mRes.json();
                        const content = json.choices?.[0]?.message?.content?.trim();
                        if (content) {
                            extractedText = content;
                            break;
                        }
                    }
                }
                catch {
                    // Try next candidate
                }
            }
        }
        if (!extractedText && process.env.OPENROUTER_API_KEY && file.mimetype.startsWith('image/')) {
            for (const modelName of aiModels_1.OPENROUTER_CANDIDATE_MODELS.slice(0, 2)) {
                try {
                    const orRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                        method: 'POST',
                        signal: AbortSignal.timeout(10000),
                        headers: {
                            Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
                            'Content-Type': 'application/json',
                        },
                        body: JSON.stringify({
                            model: modelName,
                            temperature: 0.1,
                            max_tokens: 1500,
                            messages: [
                                {
                                    role: 'user',
                                    content: [
                                        { type: 'text', text: ocrPrompt },
                                        {
                                            type: 'image_url',
                                            image_url: { url: `data:${file.mimetype};base64,${base64Data}` },
                                        },
                                    ],
                                },
                            ],
                        }),
                    });
                    if (orRes.ok) {
                        const json = await orRes.json();
                        const content = json.choices?.[0]?.message?.content?.trim();
                        if (content) {
                            extractedText = content;
                            break;
                        }
                    }
                }
                catch {
                    // Try next candidate
                }
            }
        }
        if (!extractedText && process.env.GEMINI_API_KEY) {
            const genAI = new generative_ai_1.GoogleGenerativeAI(process.env.GEMINI_API_KEY);
            for (const modelName of aiModels_1.GEMINI_CANDIDATE_MODELS) {
                try {
                    const model = genAI.getGenerativeModel({
                        model: modelName,
                        generationConfig: { temperature: 0.1, maxOutputTokens: 1500 },
                    });
                    const out = await model.generateContent([
                        ocrPrompt,
                        { inlineData: { data: base64Data, mimeType: file.mimetype } },
                    ]);
                    const candidate = out.response.text()?.trim();
                    if (candidate) {
                        extractedText = candidate;
                        break;
                    }
                }
                catch {
                    // Try next model candidate
                }
            }
        }
        if (!extractedText || /^NO_AREAS_FOUND$/i.test(extractedText.trim())) {
            return res.status(422).json({
                error: 'Could not detect clear exam topics in that file. Please try a sharper photo or paste the topics.',
            });
        }
        const blueprint = (0, examFocus_1.parseExamBlueprint)(extractedText);
        const areas = blueprint && blueprint.areas.length > 0
            ? blueprint.areas.map((area) => area.title)
            : (0, examFocus_1.parseLecturerAreasInput)(extractedText);
        if (areas.length === 0) {
            return res.status(422).json({
                error: 'No exam topics found in the uploaded file.',
            });
        }
        void (0, quota_1.consumeUserQuota)(req.user.id, 'handwriting_scan', 'default').catch(() => { });
        return res.json({
            rawText: extractedText.trim(),
            areas,
            blueprint,
            source: 'vision_ocr',
        });
    }
    catch (err) {
        console.error('[ExamFocus] Area extraction error:', err);
        return res.status(500).json({ error: 'Failed to extract exam areas from file.' });
    }
});
/**
 * POST /api/exam-focus/generate
 * Scrapes matching slides & past paper questions for lecturer areas and saves an Exam Focus Pack.
 */
router.post('/generate', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 10, maxConcurrent: 2 }), async (req, res) => {
    try {
        const parsedBody = examFocus_1.ExamFocusGenerateInputSchema.safeParse(req.body);
        if (!parsedBody.success) {
            return res.status(400).json({
                error: 'Invalid exam focus payload',
                details: parsedBody.error.format(),
            });
        }
        const { courseId, title, rawAreasInput, forceRefresh } = parsedBody.data;
        const userId = req.user.id;
        const course = await verifyCourseOwnership(userId, courseId);
        if (!course) {
            return res.status(400).json({ error: 'Valid course required to generate Exam Focus pack.' });
        }
        const targetCourseId = course.id;
        const blueprint = parsedBody.data.blueprint
            ? (0, examFocus_1.normalizeExamBlueprint)(parsedBody.data.blueprint)
            : (0, examFocus_1.parseExamBlueprint)(rawAreasInput);
        const parsedAreas = (0, examFocus_1.parseLecturerAreasInput)(rawAreasInput);
        const areas = blueprint && blueprint.areas.length > 0
            ? blueprint.areas.map((area) => area.title)
            : parsedAreas;
        if (areas.length === 0) {
            return res.status(400).json({ error: 'Enter at least one valid exam area or topic.' });
        }
        const areasHash = (0, examFocus_1.computeAreasHash)(areas);
        const packTitle = title ||
            `${course.course_code || course.title} Exam Focus (${areas.length} ${areas.length === 1 ? 'Area' : 'Areas'})`;
        if (!forceRefresh) {
            try {
                const { data: existingPack, error: existingErr } = await supabase_1.supabaseAdmin
                    .from('exam_focus_packs')
                    .select('id, user_id, course_id, title, raw_areas_input, areas, areas_hash, blueprint, matched_slides, matched_questions, generated_questions, study_summary, coverage_gaps, created_at, updated_at')
                    .eq('user_id', userId)
                    .in('course_id', Array.from(new Set([targetCourseId, courseId])))
                    .eq('areas_hash', areasHash)
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();
                if (!existingErr && existingPack) {
                    return res.json({ ...existingPack, cached: true, persisted: true });
                }
            }
            catch {
                // Proceed with fresh scrape if lookup unavailable
            }
        }
        const { slides, questions } = await scrapeCourseContent(userId, course);
        const { matchedSlides, matchedQuestions, coverageGaps } = (0, examFocus_1.matchSlidesAndQuestionsToAreas)({
            areas,
            slides,
            questions,
        });
        const { summaries, aiUsed } = await synthesizePackSummary(userId, course, areas, matchedSlides, matchedQuestions, coverageGaps);
        const now = new Date().toISOString();
        const baseRecord = {
            user_id: userId,
            course_id: targetCourseId,
            title: packTitle,
            raw_areas_input: rawAreasInput,
            areas,
            areas_hash: areasHash,
            blueprint: blueprint || null,
            matched_slides: matchedSlides,
            matched_questions: matchedQuestions,
            generated_questions: [],
            study_summary: summaries,
            coverage_gaps: coverageGaps,
            created_at: now,
            updated_at: now,
        };
        const { data: inserted, error: insertErr } = await supabase_1.supabaseAdmin
            .from('exam_focus_packs')
            .insert(baseRecord)
            .select('id, user_id, course_id, title, raw_areas_input, areas, areas_hash, blueprint, matched_slides, matched_questions, generated_questions, study_summary, coverage_gaps, created_at, updated_at')
            .single();
        coursePacksCache.delete(`${userId}:${targetCourseId}`);
        coursePacksCache.delete(`${userId}:${courseId}`);
        if (!insertErr && inserted) {
            return res.json({
                ...inserted,
                ai_synthesized: aiUsed,
                persisted: true,
            });
        }
        if (insertErr && !isMissingTableError(insertErr)) {
            throw insertErr;
        }
        const fallbackId = `local-${(0, crypto_1.randomUUID)()}`;
        const localPack = { id: fallbackId, ...baseRecord, ai_synthesized: aiUsed, persisted: false };
        ephemeralPackStore.set(`${userId}:${targetCourseId}:${fallbackId}`, localPack);
        ephemeralPackStore.set(`${userId}:${courseId}:${fallbackId}`, localPack);
        return res.json(localPack);
    }
    catch (err) {
        console.error('[ExamFocus] Generate pack error:', err);
        return res.status(500).json({ error: 'Failed to generate Exam Focus Pack.' });
    }
});
/**
 * GET /api/exam-focus/mastery?courseId=...
 * Returns evidence-based mastery records, exam readiness and the active blueprint.
 */
router.get('/mastery', async (req, res) => {
    try {
        const userId = req.user.id;
        const courseId = String(req.query.courseId || '').trim();
        if (!courseId) {
            return res.status(400).json({ error: 'courseId query parameter is required.' });
        }
        const course = await verifyCourseOwnership(userId, courseId);
        if (!course) {
            return res.json({ records: [], readiness: null, blueprint: null });
        }
        const records = await loadMasteryRecords(userId, course.id);
        const blueprint = await latestCourseBlueprint(course.id, userId);
        const readiness = (0, examFocus_1.computeExamReadiness)({
            blueprint,
            records,
            manual: manualStatusMap(records),
        });
        return res.json({ records, readiness, blueprint });
    }
    catch (err) {
        console.error('[ExamFocus] Load mastery error:', err);
        return res.status(500).json({ error: 'Failed to load exam mastery.' });
    }
});
/**
 * POST /api/exam-focus/mastery
 * Records graded evidence or a manual status for an exam area.
 */
router.post('/mastery', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 60, maxConcurrent: 10 }), async (req, res) => {
    try {
        const parsedBody = MasteryUpdateSchema.safeParse(req.body);
        if (!parsedBody.success) {
            return res.status(400).json({
                error: 'Invalid mastery payload',
                details: parsedBody.error.format(),
            });
        }
        const userId = req.user.id;
        const { courseId, evidence, areaTitle, manualStatus } = parsedBody.data;
        const course = await verifyCourseOwnership(userId, courseId);
        if (!course) {
            return res.status(404).json({ error: 'Course not found or access denied.' });
        }
        let records = await loadMasteryRecords(userId, course.id);
        if (Array.isArray(evidence) && evidence.length > 0) {
            records = (0, examFocus_1.updateMasteryFromEvidence)({
                existing: records,
                evidence: evidence,
            });
            await saveMasteryRecords(userId, course.id, records);
        }
        if (areaTitle && manualStatus) {
            const key = (0, examFocus_1.normalizeAreaKey)(areaTitle);
            const existing = records.find((record) => record.area_key === key);
            // Once an area has graded evidence, the evidence decides the status so a
            // manual tap cannot inflate readiness. Manual status only applies to
            // areas the student has not attempted yet.
            const effectiveStatus = existing && existing.attempts > 0 ? existing.status : manualStatus;
            const manualRecord = existing
                ? { ...existing, status: effectiveStatus }
                : {
                    area_key: key,
                    area_title: areaTitle,
                    status: manualStatus,
                    evidence_score: 0,
                    attempts: 0,
                    marks_awarded: 0,
                    marks_available: 0,
                    ease_factor: 2.5,
                    interval_days: 0,
                    repetitions: 0,
                    last_reviewed_at: null,
                    next_review_at: null,
                };
            await saveMasteryRecords(userId, course.id, [manualRecord]);
            records = [
                ...records.filter((record) => record.area_key !== key),
                manualRecord,
            ].sort((a, b) => a.area_title.localeCompare(b.area_title));
        }
        const blueprint = await latestCourseBlueprint(course.id, userId);
        const readiness = (0, examFocus_1.computeExamReadiness)({
            blueprint,
            records,
            manual: manualStatusMap(records),
        });
        return res.json({ records, readiness, blueprint });
    }
    catch (err) {
        console.error('[ExamFocus] Save mastery error:', err);
        return res.status(500).json({ error: 'Failed to save exam mastery.' });
    }
});
/**
 * POST /api/exam-focus/:packId/mock
 * Generates a blueprint-shaped timed mock examination and persists an attempt.
 */
router.post('/:packId/mock', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 10, maxConcurrent: 2 }), async (req, res) => {
    try {
        const parsedBody = MockGenerateSchema.safeParse(req.body || {});
        if (!parsedBody.success) {
            return res.status(400).json({ error: 'Invalid mock request.' });
        }
        const userId = req.user.id;
        const packId = String(req.params.packId);
        const hintCourseId = parsedBody.data.courseId;
        let pack = null;
        if (!packId.startsWith('local-')) {
            const { data, error } = await supabase_1.supabaseAdmin
                .from('exam_focus_packs')
                .select('id, user_id, course_id, title, raw_areas_input, areas, blueprint, matched_slides, matched_questions')
                .eq('id', packId)
                .eq('user_id', userId)
                .maybeSingle();
            if (!error && data)
                pack = data;
        }
        else if (hintCourseId) {
            pack = ephemeralPackStore.get(`${userId}:${hintCourseId}:${packId}`);
        }
        if (!pack) {
            return res.status(404).json({ error: 'Exam Focus Pack not found.' });
        }
        const resolvedCourseId = pack.course_id || hintCourseId;
        if (!resolvedCourseId) {
            return res.status(404).json({ error: 'Course not found for this pack.' });
        }
        const course = await verifyCourseOwnership(userId, resolvedCourseId);
        if (!course) {
            return res.status(404).json({ error: 'Course not found or access denied.' });
        }
        const blueprint = await resolvePackBlueprint(pack);
        if (!blueprint || blueprint.sections.length === 0) {
            return res.status(400).json({
                error: 'blueprint_required',
                message: 'Add the exam structure first (sections, question counts, marks and answer rules) before starting a timed mock.',
            });
        }
        const matchedSlides = Array.isArray(pack.matched_slides)
            ? pack.matched_slides
            : [];
        const matchedQuestions = Array.isArray(pack.matched_questions)
            ? pack.matched_questions
            : [];
        const courseCode = course.course_code || blueprint.course_code || 'COURSE';
        const courseTitle = course.title || blueprint.course_title || 'Course';
        let mock = (0, examFocus_1.buildDeterministicMockExam)({
            blueprint,
            courseCode,
            courseTitle,
            matchedSlides,
        });
        const quota = await (0, quota_1.checkUserQuota)(userId, 'exam_focus', 'default');
        if (quota.allowed) {
            const prompt = (0, examFocus_1.buildMockExamPrompt)({
                blueprint,
                courseCode,
                courseTitle,
                matchedSlides,
                matchedQuestions,
            });
            const raw = await generateJsonWithGeminiOrFallback(prompt, 0.15, 8000);
            if (raw) {
                mock = (0, examFocus_1.parseMockExamJson)(raw, {
                    blueprint,
                    courseCode,
                    courseTitle,
                    matchedSlides,
                });
                void (0, quota_1.consumeUserQuota)(userId, 'exam_focus', 'default').catch(() => { });
            }
        }
        let attemptId = null;
        const { data: attemptRow, error: attemptErr } = await supabase_1.supabaseAdmin
            .from('exam_mock_attempts')
            .insert({
            user_id: userId,
            course_id: course.id,
            pack_id: pack.id && !String(pack.id).startsWith('local-') ? pack.id : null,
            blueprint,
            mock,
            status: 'in_progress',
            started_at: new Date().toISOString(),
        })
            .select('id')
            .single();
        if (!attemptErr && attemptRow) {
            attemptId = attemptRow.id;
        }
        else if (attemptErr && !isMissingTableError(attemptErr)) {
            console.warn('[ExamFocus] Mock attempt persist notice:', attemptErr.message);
        }
        return res.json({
            attemptId,
            mock,
            blueprint,
            persisted: Boolean(attemptId),
        });
    }
    catch (err) {
        console.error('[ExamFocus] Mock generation error:', err);
        return res.status(500).json({ error: 'Failed to generate timed mock examination.' });
    }
});
/**
 * POST /api/exam-focus/:packId/mock/grade
 * Deterministic MCQ scoring + AI theory grading, persisted section scores and mastery.
 */
router.post('/:packId/mock/grade', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 10, maxConcurrent: 3 }), async (req, res) => {
    try {
        const parsedBody = MockGradeSchema.safeParse(req.body);
        if (!parsedBody.success) {
            return res.status(400).json({
                error: 'Invalid mock answers',
                details: parsedBody.error.format(),
            });
        }
        const userId = req.user.id;
        const { attemptId, answers } = parsedBody.data;
        const { data: attempt, error: attemptErr } = await supabase_1.supabaseAdmin
            .from('exam_mock_attempts')
            .select('*')
            .eq('id', attemptId)
            .eq('user_id', userId)
            .maybeSingle();
        if (attemptErr || !attempt) {
            return res.status(404).json({ error: 'Mock attempt not found.' });
        }
        const mock = attempt.mock;
        if (!mock || !Array.isArray(mock.questions) || mock.questions.length === 0) {
            return res.status(400).json({ error: 'This mock attempt has no questions to grade.' });
        }
        const course = await verifyCourseOwnership(userId, attempt.course_id);
        if (!course) {
            return res.status(404).json({ error: 'Course not found or access denied.' });
        }
        const answerMap = new Map(answers.map((entry) => [entry.question_id, entry.answer || '']));
        const theoryAnswers = mock.questions
            .filter((question) => question.type === 'THEORY')
            .map((question) => ({
            id: question.id,
            question_content: question.question,
            marks_available: question.marks_available,
            student_answer: (answerMap.get(question.id) || '').trim() || '[No answer provided]',
        }));
        const theoryGrades = await gradeMockTheoryAnswers({
            courseCode: course.course_code || mock.course_code || 'COURSE',
            courseTitle: course.title || mock.course_title || 'Course',
            answers: theoryAnswers,
        });
        const answerRecords = [];
        const results = [];
        for (const question of mock.questions) {
            const rawAnswer = (answerMap.get(question.id) || '').trim();
            let marksAwarded = 0;
            let feedback = '';
            let modelAnswer = '';
            let graded = true;
            if (question.type === 'MCQ') {
                const correct = extractChoiceLetter(question.correct_answer);
                const chosen = extractChoiceLetter(rawAnswer);
                marksAwarded = chosen && correct && chosen === correct ? question.marks_available : 0;
                feedback = chosen
                    ? marksAwarded > 0
                        ? `Correct. ${question.explanation || ''}`.trim()
                        : `Incorrect. The correct answer is ${correct || 'not available'}. ${question.explanation || ''}`.trim()
                    : 'No answer selected.';
                modelAnswer = question.explanation || question.correct_answer;
            }
            else {
                const gradedItem = theoryGrades.get(question.id);
                if (gradedItem) {
                    marksAwarded = gradedItem.marks_awarded;
                    feedback = gradedItem.feedback;
                    modelAnswer = gradedItem.model_answer || question.correct_answer;
                }
                else {
                    marksAwarded = heuristicTheoryGrade(rawAnswer, `${question.correct_answer} ${question.explanation}`, question.marks_available);
                    feedback =
                        'Automatic examiner grading was unavailable, so this is an estimated mark based on key-point coverage. Review the model answer and mark yourself.';
                    modelAnswer = question.correct_answer;
                    graded = false;
                }
            }
            marksAwarded = Math.max(0, Math.min(question.marks_available, marksAwarded));
            answerRecords.push({
                question_id: question.id,
                area: question.area,
                question_type: question.type,
                marks_available: question.marks_available,
                marks_awarded: marksAwarded,
                graded,
            });
            results.push({
                question_id: question.id,
                area: question.area,
                type: question.type,
                question: question.question,
                student_answer: rawAnswer,
                marks_awarded: marksAwarded,
                marks_available: question.marks_available,
                correct_answer: question.correct_answer,
                feedback,
                model_answer: modelAnswer,
                graded,
            });
        }
        const sectionScores = (0, examFocus_1.computeMockSectionScores)(mock, answerRecords);
        const existingMastery = await loadMasteryRecords(userId, course.id);
        const mastery = (0, examFocus_1.updateMasteryFromEvidence)({
            existing: existingMastery,
            evidence: answerRecords.map((record) => ({
                area: record.area,
                marks_awarded: record.marks_awarded,
                marks_available: record.marks_available,
                graded: record.graded,
            })),
        });
        await saveMasteryRecords(userId, course.id, mastery);
        const blueprint = attempt.blueprint || (await resolvePackBlueprint(attempt));
        const readiness = (0, examFocus_1.computeExamReadiness)({
            blueprint,
            records: mastery,
            manual: manualStatusMap(mastery),
        });
        const submittedAt = new Date().toISOString();
        const { error: updateErr } = await supabase_1.supabaseAdmin
            .from('exam_mock_attempts')
            .update({
            answers: results,
            section_scores: sectionScores.sections,
            score_awarded: sectionScores.score_awarded,
            score_available: sectionScores.score_available,
            percentage: sectionScores.percentage,
            status: 'graded',
            submitted_at: submittedAt,
        })
            .eq('id', attemptId)
            .eq('user_id', userId);
        if (updateErr && !isMissingTableError(updateErr)) {
            console.warn('[ExamFocus] Mock grade persist notice:', updateErr.message);
        }
        return res.json({
            attemptId,
            submitted_at: submittedAt,
            score_awarded: sectionScores.score_awarded,
            score_available: sectionScores.score_available,
            percentage: sectionScores.percentage,
            sections: sectionScores.sections,
            results,
            mastery,
            readiness,
        });
    }
    catch (err) {
        console.error('[ExamFocus] Mock grading error:', err);
        return res.status(500).json({ error: 'Failed to grade timed mock examination.' });
    }
});
/**
 * GET /api/exam-focus/:courseId
 * Lists saved Exam Focus Packs for an owned course.
 */
router.get('/:courseId', async (req, res) => {
    try {
        const userId = req.user.id;
        const courseId = String(req.params.courseId);
        const course = await verifyCourseOwnership(userId, courseId);
        if (!course) {
            // Do not return 404 to avoid polluting browser console or breaking frontend transitions
            return res.json([]);
        }
        const resolvedCourseId = course.id;
        const cacheKey = `${userId}:${resolvedCourseId}`;
        const cached = coursePacksCache.get(cacheKey);
        if (cached) {
            res.setHeader('Cache-Control', 'private, max-age=15, stale-while-revalidate=30');
            return res.json(cached);
        }
        const courseIds = Array.from(new Set([resolvedCourseId, courseId]));
        const { data, error } = await supabase_1.supabaseAdmin
            .from('exam_focus_packs')
            .select('id, user_id, course_id, title, raw_areas_input, areas, areas_hash, blueprint, matched_slides, matched_questions, generated_questions, study_summary, coverage_gaps, created_at, updated_at')
            .eq('user_id', userId)
            .in('course_id', courseIds)
            .order('created_at', { ascending: false })
            .limit(20);
        if (error && !isMissingTableError(error)) {
            throw error;
        }
        const packs = Array.isArray(data) ? data : [];
        coursePacksCache.set(cacheKey, packs);
        res.setHeader('Cache-Control', 'no-store');
        return res.json(packs);
    }
    catch (err) {
        console.error('[ExamFocus] List packs error:', err);
        return res.status(500).json({ error: 'Failed to load Exam Focus Packs.' });
    }
});
/**
 * POST /api/exam-focus/:packId/generate-practice
 * Generates targeted MCQ + Theory practice questions grounded in an area's matched slides.
 */
router.post('/:packId/generate-practice', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 30, maxConcurrent: 5 }), async (req, res) => {
    try {
        const parsedBody = examFocus_1.ExamFocusPracticeGenerateInputSchema.safeParse(req.body);
        if (!parsedBody.success) {
            return res.status(400).json({ error: 'Invalid area parameter' });
        }
        const userId = req.user.id;
        const packId = String(req.params.packId);
        const { area, courseId: hintCourseId, matchedSlidesFallback } = parsedBody.data;
        let pack = null;
        let isPersisted = false;
        if (!packId.startsWith('local-')) {
            const { data, error } = await supabase_1.supabaseAdmin
                .from('exam_focus_packs')
                .select('id, user_id, course_id, matched_slides, matched_questions, generated_questions')
                .eq('id', packId)
                .eq('user_id', userId)
                .maybeSingle();
            if (!error && data) {
                pack = data;
                isPersisted = true;
            }
        }
        else if (hintCourseId) {
            pack = ephemeralPackStore.get(`${userId}:${hintCourseId}:${packId}`);
        }
        const resolvedCourseId = pack?.course_id || hintCourseId;
        if (!resolvedCourseId) {
            return res.status(404).json({ error: 'Exam Focus Pack not found.' });
        }
        const course = await verifyCourseOwnership(userId, resolvedCourseId);
        if (!course) {
            return res.status(404).json({ error: 'Course not found or access denied.' });
        }
        const areaSlides = (pack?.matched_slides ||
            matchedSlidesFallback ||
            []).filter((s) => s.area.toLowerCase() === area.toLowerCase());
        const areaExistingQs = (pack?.matched_questions || []).filter((q) => q.area.toLowerCase() === area.toLowerCase());
        let practiceQuestions = (0, examFocus_1.buildDeterministicGapPracticeQuestions)(area, areaSlides);
        const quota = await (0, quota_1.checkUserQuota)(userId, 'exam_focus', 'default');
        if (quota.allowed) {
            const prompt = (0, examFocus_1.buildGapPracticeQuestionsPrompt)({
                area,
                courseCode: course.course_code || 'COURSE',
                courseTitle: course.title,
                slides: areaSlides,
                existingQuestions: areaExistingQs,
            });
            const raw = await generateJsonWithGeminiOrFallback(prompt, 0.15);
            if (raw) {
                practiceQuestions = (0, examFocus_1.parseGapPracticeQuestionsJson)(raw, {
                    area,
                    validSlideNumbers: areaSlides.map((s) => s.slide_number),
                    courseTitle: course.title,
                    slides: areaSlides,
                });
                void (0, quota_1.consumeUserQuota)(userId, 'exam_focus', 'default').catch(() => { });
            }
        }
        const existingGenerated = Array.isArray(pack?.generated_questions) ? pack.generated_questions : [];
        const updatedGenerated = [
            ...existingGenerated.filter((entry) => String(entry?.area || '').toLowerCase() !== area.toLowerCase()),
            {
                area,
                questions: practiceQuestions,
                created_at: new Date().toISOString(),
            },
        ];
        let savedToDb = false;
        if (isPersisted && pack?.id) {
            const { error: updErr } = await supabase_1.supabaseAdmin
                .from('exam_focus_packs')
                .update({
                generated_questions: updatedGenerated,
                updated_at: new Date().toISOString(),
            })
                .eq('id', pack.id)
                .eq('user_id', userId);
            if (updErr) {
                console.error('[ExamFocus] Failed to persist generated_questions:', updErr);
            }
            else {
                savedToDb = true;
            }
            coursePacksCache.delete(`${userId}:${course.id}`);
        }
        else if (pack) {
            pack.generated_questions = updatedGenerated;
            ephemeralPackStore.set(`${userId}:${course.id}:${packId}`, pack);
        }
        return res.json({
            area,
            questions: practiceQuestions,
            generated_questions: updatedGenerated,
            persisted: savedToDb,
        });
    }
    catch (err) {
        console.error('[ExamFocus] Practice question generation error:', err);
        return res.status(500).json({ error: 'Failed to generate targeted practice questions.' });
    }
});
/**
 * POST /api/exam-focus/:packId/refresh
 * Re-scrapes newly uploaded lecture slides and past papers for an existing saved pack.
 */
router.post('/:packId/refresh', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 10, maxConcurrent: 2 }), async (req, res) => {
    try {
        const userId = req.user.id;
        const packId = String(req.params.packId);
        const { data: existing, error } = await supabase_1.supabaseAdmin
            .from('exam_focus_packs')
            .select('id, user_id, course_id, title, raw_areas_input, areas, areas_hash, blueprint, generated_questions')
            .eq('id', packId)
            .eq('user_id', userId)
            .maybeSingle();
        if (error || !existing) {
            return res.status(404).json({ error: 'Saved Exam Focus Pack not found.' });
        }
        const course = await verifyCourseOwnership(userId, existing.course_id);
        if (!course) {
            return res.status(404).json({ error: 'Course not found.' });
        }
        const areas = Array.isArray(existing.areas)
            ? existing.areas
            : (0, examFocus_1.parseLecturerAreasInput)(existing.raw_areas_input || '');
        const { slides, questions } = await scrapeCourseContent(userId, course);
        const { matchedSlides, matchedQuestions, coverageGaps } = (0, examFocus_1.matchSlidesAndQuestionsToAreas)({
            areas,
            slides,
            questions,
        });
        const { summaries, aiUsed } = await synthesizePackSummary(userId, course, areas, matchedSlides, matchedQuestions, coverageGaps);
        const { data: updated, error: updErr } = await supabase_1.supabaseAdmin
            .from('exam_focus_packs')
            .update({
            matched_slides: matchedSlides,
            matched_questions: matchedQuestions,
            blueprint: existing.blueprint || (0, examFocus_1.parseExamBlueprint)(existing.raw_areas_input || ''),
            study_summary: summaries,
            coverage_gaps: coverageGaps,
            updated_at: new Date().toISOString(),
        })
            .eq('id', packId)
            .eq('user_id', userId)
            .select('id, user_id, course_id, title, raw_areas_input, areas, areas_hash, blueprint, matched_slides, matched_questions, generated_questions, study_summary, coverage_gaps, created_at, updated_at')
            .single();
        if (updErr)
            throw updErr;
        coursePacksCache.delete(`${userId}:${course.id}`);
        return res.json({ ...updated, ai_synthesized: aiUsed, persisted: true });
    }
    catch (err) {
        console.error('[ExamFocus] Refresh pack error:', err);
        return res.status(500).json({ error: 'Failed to refresh Exam Focus Pack.' });
    }
});
/**
 * DELETE /api/exam-focus/:packId
 * Owner-scoped deletion of a saved Exam Focus Pack.
 */
router.delete('/:packId', async (req, res) => {
    try {
        const userId = req.user.id;
        const packId = String(req.params.packId);
        const { data: deleted, error } = await supabase_1.supabaseAdmin
            .from('exam_focus_packs')
            .delete()
            .eq('id', packId)
            .eq('user_id', userId)
            .select('course_id')
            .maybeSingle();
        if (error && !isMissingTableError(error)) {
            throw error;
        }
        if (deleted?.course_id) {
            coursePacksCache.delete(`${userId}:${deleted.course_id}`);
        }
        else {
            coursePacksCache.invalidatePrefix(`${userId}:`);
        }
        return res.json({ success: true });
    }
    catch (err) {
        console.error('[ExamFocus] Delete pack error:', err);
        return res.status(500).json({ error: 'Failed to delete Exam Focus Pack.' });
    }
});
exports.default = router;
