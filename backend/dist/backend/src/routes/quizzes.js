"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const auth_1 = require("../middleware/auth");
const quotaGuard_1 = require("../middleware/quotaGuard");
const router_1 = require("../lib/ai/router");
const quota_1 = require("../lib/ai/quota");
const supabase_1 = require("../lib/supabase");
const router = (0, express_1.Router)();
router.use(auth_1.authenticateUser);
function parseQuizPayload(raw) {
    let value = raw;
    if (typeof value === 'string') {
        const cleaned = value
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```\s*$/i, '')
            .trim();
        try {
            value = JSON.parse(cleaned);
        }
        catch {
            const arrMatch = cleaned.match(/\[[\s\S]*\]/);
            if (arrMatch) {
                try {
                    value = JSON.parse(arrMatch[0]);
                }
                catch {
                    return [];
                }
            }
            else {
                const objMatch = cleaned.match(/\{[\s\S]*\}/);
                if (!objMatch)
                    return [];
                try {
                    value = JSON.parse(objMatch[0]);
                }
                catch {
                    return [];
                }
            }
        }
    }
    if (Array.isArray(value))
        return value;
    if (value && typeof value === 'object') {
        const obj = value;
        if (Array.isArray(obj.questions))
            return obj.questions;
        if (Array.isArray(obj.quiz))
            return obj.quiz;
        if (Array.isArray(obj.items))
            return obj.items;
        if (Array.isArray(obj.data))
            return obj.data;
    }
    return [];
}
function normalizeQuizType(rawType, options) {
    const t = String(rawType || '').trim().toLowerCase();
    if (t === 'fill_in' || t === 'fill-in' || t === 'fill_in_blank' || t === 'blank')
        return 'fill_in';
    if (t === 'theory' || t === 'essay' || t === 'short_answer')
        return 'theory';
    if (Array.isArray(options) && options.length >= 2)
        return 'mcq';
    return t === 'mcq' ? 'mcq' : 'theory';
}
// Generate quiz using AI
router.post('/generate', (0, quotaGuard_1.withAIQuota)('quiz_generation'), async (req, res) => {
    const { lectureId, questionCount = 5, difficulty = 'medium' } = req.body;
    if (!lectureId) {
        return res.status(400).json({ error: 'lectureId is required' });
    }
    // Verify the requesting user owns this lecture via its parent course
    const { data: lectureRow, error: lecErr } = await supabase_1.supabaseAdmin
        .from('lectures')
        .select('id, course_id, courses!inner(user_id)')
        .eq('id', lectureId)
        .maybeSingle();
    if (lecErr || !lectureRow || lectureRow.courses?.user_id !== req.user.id) {
        return res.status(404).json({ error: 'Lecture not found or access denied.' });
    }
    // Fetch slides from DB for the given lecture — use raw_text for text-based generation
    const { data: slides, error: slidesErr } = await supabase_1.supabaseAdmin
        .from('slides')
        .select('slide_number, raw_text, explanation, image_url')
        .eq('lecture_id', lectureId)
        .order('slide_number');
    if (slidesErr) {
        console.error('Failed to fetch slides for quiz generation:', slidesErr);
        return res.status(500).json({ error: 'Failed to retrieve lecture slides.' });
    }
    if (!slides || slides.length === 0) {
        return res.status(400).json({ error: 'No slides found for this lecture. Please upload slides first.' });
    }
    // Build text content from slides (raw_text or explanation fallback)
    const slideTexts = slides
        .map((s) => {
        const content = (s.raw_text || s.explanation || '').trim();
        return content ? `[Slide ${s.slide_number}]\n${content}` : '';
    })
        .filter(Boolean);
    if (slideTexts.length === 0) {
        return res.status(400).json({ error: 'Slides have no readable text content yet. Cannot generate quiz.' });
    }
    const slidesPrompt = slideTexts.join('\n\n').slice(0, 28000);
    const aiReq = {
        task: 'batch_text',
        feature: 'quiz_generation',
        payload: { prompt: slidesPrompt, questionCount, difficulty },
        userId: req.user.id,
        priority: 'high',
        identifiers: [lectureId, String(questionCount), difficulty]
    };
    try {
        const response = await (0, router_1.routeRequest)(aiReq);
        (0, quota_1.consumeUserQuota)(aiReq.userId, aiReq.feature, req.body?.model_tier || req.headers?.['x-model-tier'] || 'default').catch(console.error);
        const questionsData = parseQuizPayload(response.result)
            .filter((q) => q && typeof q.question === 'string' && q.question.trim().length > 0);
        if (questionsData.length === 0) {
            return res.status(502).json({ error: 'AI returned an invalid quiz format. Please retry.' });
        }
        const toInsert = questionsData.map((q) => {
            const normalizedOptions = Array.isArray(q.options)
                ? q.options.map((opt, idx) => typeof opt === 'string'
                    ? { label: String.fromCharCode(65 + idx), text: opt }
                    : {
                        label: String(opt?.label || String.fromCharCode(65 + idx)).toUpperCase(),
                        text: String(opt?.text || ''),
                    })
                : [];
            const qType = normalizeQuizType(q.type, normalizedOptions);
            return {
                lecture_id: lectureId,
                question: String(q.question).trim(),
                options: normalizedOptions,
                correct_option: String(q.correct_option || '').trim(),
                explanation: String(q.explanation || '').trim(),
                difficulty: difficulty === 'hard' ? 5 : difficulty === 'medium' ? 3 : 1,
                type: qType,
            };
        });
        const { data: insertedRows, error: insertErr } = await supabase_1.supabaseAdmin
            .from('quiz_questions')
            .insert(toInsert)
            .select('*');
        if (insertErr || !insertedRows || insertedRows.length === 0) {
            console.error('Failed to insert quiz questions:', insertErr);
            if (insertErr?.code === '23503') {
                return res.status(400).json({ error: 'Cannot generate a quiz for a placeholder lecture. Please upload slides first.' });
            }
            return res.status(500).json({ error: 'Failed to save generated quiz questions to the database.' });
        }
        return res.json({
            success: true,
            count: insertedRows.length,
            questions: insertedRows,
        });
    }
    catch (err) {
        return res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
router.get('/', async (req, res) => {
    try {
        const lectureIdsParam = req.query.lectureIds;
        if (!lectureIdsParam) {
            return res.status(400).json({ error: 'lectureIds is required' });
        }
        const lectureIds = lectureIdsParam
            .split(',')
            .map((id) => id.trim())
            .filter(Boolean);
        if (lectureIds.length === 0) {
            return res.json({ data: [] });
        }
        // Verify ownership across the requested lecture IDs
        const { data: ownedLectures, error: lecErr } = await supabase_1.supabaseAdmin
            .from('lectures')
            .select('id, courses!inner(user_id)')
            .in('id', lectureIds);
        if (lecErr)
            throw lecErr;
        const ownedIds = (ownedLectures || [])
            .filter((l) => l.courses?.user_id === req.user.id)
            .map((l) => l.id);
        if (ownedIds.length === 0) {
            return res.json({ data: [] });
        }
        const { data, error } = await supabase_1.supabaseAdmin
            .from('quiz_questions')
            .select('*')
            .in('lecture_id', ownedIds);
        if (error)
            throw error;
        res.setHeader('Cache-Control', 'no-store');
        res.json({ data: data || [] });
    }
    catch (err) {
        res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
router.post('/attempt', async (req, res) => {
    const { lectureId, score, total, timeTaken } = req.body;
    const userId = req.user.id;
    try {
        // Best-effort course_id lookup for analytics/course scoping.
        let courseId = null;
        try {
            const { data: lec } = await supabase_1.supabaseAdmin
                .from('lectures')
                .select('id, course_id')
                .eq('id', lectureId)
                .maybeSingle();
            courseId = lec?.course_id || null;
        }
        catch { }
        const payload = {
            user_id: userId,
            lecture_id: lectureId,
            score,
            total,
            time_taken: timeTaken,
            completed_at: new Date().toISOString(),
        };
        if (courseId)
            payload.course_id = courseId;
        const { error: insertError } = await (0, supabase_1.supabaseAsUser)(req.user.jwt).from('quiz_attempts').insert(payload);
        if (insertError) {
            console.error('Failed to insert quiz attempt:', insertError);
            return res.status(500).json({ error: 'Failed to record attempt.' });
        }
        res.json({ success: true });
    }
    catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
exports.default = router;
