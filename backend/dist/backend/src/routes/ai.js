"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const auth_1 = require("../middleware/auth");
const rateLimit_1 = require("../middleware/rateLimit");
const expensiveGuard_1 = require("../middleware/expensiveGuard");
const quotaGuard_1 = require("../middleware/quotaGuard");
const router_1 = require("../lib/ai/router");
const quota_1 = require("../lib/ai/quota");
const supabase_1 = require("../lib/supabase");
const router = (0, express_1.Router)();
router.use(auth_1.authenticateUser);
router.use(rateLimit_1.rateLimit);
// NOTE: protectExpensiveEndpoint is applied PER-ROUTE below, not globally.
// /explain is a high-frequency route (called on every slide view) and needs
// much higher limits than compute-heavy routes like /math-ocr or /ocr.
router.use((0, expensiveGuard_1.deduplicateInFlightRequests)({ methods: ['GET', 'POST'] }));
const multer_1 = __importDefault(require("multer"));
const groq_sdk_1 = __importDefault(require("groq-sdk"));
const generative_ai_1 = require("@google/generative-ai");
const mathjs_1 = require("mathjs");
const aiModels_1 = require("../../../shared/constants/aiModels");
const aiTutor_1 = require("../../../shared/lib/aiTutor");
const groundingVerifier_1 = require("../../../shared/lib/groundingVerifier");
const latexNormalizer_1 = require("../../../shared/lib/latexNormalizer");
const mathSolver_1 = require("../../../shared/lib/mathSolver");
const zod_1 = require("zod");
const lectureNarrator_1 = require("../../../shared/lib/lectureNarrator");
const upload = (0, multer_1.default)({ storage: multer_1.default.memoryStorage() });
const GEMINI_VISION_MODELS = [...aiModels_1.GEMINI_CANDIDATE_MODELS];
async function callWithFallback(genAI, models, buildRequest) {
    let lastErr;
    for (const modelName of models) {
        try {
            const model = genAI.getGenerativeModel({ model: modelName });
            return await buildRequest(model);
        }
        catch (err) {
            const msg = err?.message?.toLowerCase() || '';
            const status = err?.status;
            const isTransientError = msg.includes('503') || msg.includes('unavailable') || status === 503 ||
                msg.includes('429') || msg.includes('too many requests') || msg.includes('quota') || status === 429 ||
                msg.includes('404') || msg.includes('not found') || status === 404 ||
                msg.includes('403') || msg.includes('forbidden') || status === 403;
            if (isTransientError) {
                lastErr = err;
                continue; // try next model
            }
            throw err; // unrecoverable — surface immediately
        }
    }
    throw lastErr;
}
router.post('/search-math', (0, quotaGuard_1.withAIQuota)('answer_improver'), async (req, res) => {
    try {
        const { type, query } = req.body;
        if (!type || !query)
            return res.status(400).json({ error: 'Missing type or query' });
        const genAI = new generative_ai_1.GoogleGenerativeAI(process.env.GEMINI_API_KEY);
        const prompt = type === 'formula'
            ? `You are a scientific math assistant. The user is searching for a formula related to: "${query}".
         Return EXACTLY ONE JSON object (and nothing else) with these keys: 
         "name" (string), "formula" (string, standard notation), "subject" (string, e.g. Physics, Calculus, Algebra).`
            : `You are a scientific math assistant. The user is searching for a scientific constant related to: "${query}".
         Return EXACTLY ONE JSON object (and nothing else) with these keys: 
         "name" (string), "symbol" (string), "value" (string, scientific notation is okay), "unit" (string), "subject" (string).`;
        const result = await callWithFallback(genAI, GEMINI_VISION_MODELS, async (model) => {
            const response = await model.generateContent(prompt);
            return response.response.text();
        });
        const jsonMatch = result.match(/\{[\s\S]*\}/);
        if (!jsonMatch)
            throw new Error("AI did not return valid JSON");
        res.json({ success: true, data: JSON.parse(jsonMatch[0]) });
    }
    catch (err) {
        console.error('Math AI search error:', err);
        res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
// Heavy compute routes: scan-notes (image OCR), ocr-math, ask (chat tutor) get stricter limits
router.post('/scan-notes', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 10, maxConcurrent: 2 }), upload.single('file'), (0, quotaGuard_1.withAIQuota)('handwriting_scan'), async (req, res) => {
    try {
        const file = req.file;
        if (!file)
            return res.status(400).json({ error: 'No image uploaded' });
        if (!file.mimetype.startsWith('image/'))
            return res.status(400).json({ error: 'Please upload a valid image' });
        const base64Image = file.buffer.toString('base64');
        const genAI = new generative_ai_1.GoogleGenerativeAI(process.env.GEMINI_API_KEY);
        const prompt = `
      You are an expert transcriber and academic assistant.
      The attached image contains handwritten (or typed) study notes.
      Please transcribe the notes precisely.
      Format the transcribed notes in clean Markdown.
      Use appropriate headings (H2, H3), bullet points, and bold text for emphasis.
      CRITICAL: For mathematical expressions, you MUST use $ for inline math (e.g. $x^2$) and $$ for block math equations (e.g. $$y = mx + b$$). DO NOT use \\( \\) or \\[ \\].
      If there are diagrams, describe them briefly.
      Do not add external information, just transcribe and format what is in the image.
    `;
        let transcription;
        try {
            const result = await callWithFallback(genAI, GEMINI_VISION_MODELS, model => model.generateContent([
                prompt,
                { inlineData: { data: base64Image, mimeType: file.mimetype } },
            ]));
            transcription = result.response.text();
        }
        catch (geminiErr) {
            console.warn('Gemini vision models failed, falling back to OpenRouter:', geminiErr.message);
            const fallbackRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    model: aiModels_1.OPENROUTER_CANDIDATE_MODELS[0],
                    messages: [
                        {
                            role: 'user',
                            content: [
                                { type: 'text', text: prompt },
                                { type: 'image_url', image_url: { url: `data:${file.mimetype};base64,${base64Image}` } }
                            ]
                        }
                    ]
                })
            });
            const fallbackData = await fallbackRes.json();
            if (!fallbackRes.ok)
                throw new Error(fallbackData.error?.message || 'OpenRouter vision request failed');
            transcription = fallbackData.choices[0]?.message?.content || '';
            if (!transcription)
                throw new Error('OpenRouter returned empty response');
        }
        const cleanTranscription = (0, latexNormalizer_1.normalizeLatexMarkdown)(transcription);
        (0, quota_1.consumeUserQuota)(req.user.id, 'handwriting_scan', req.body?.model_tier || req.headers?.['x-model-tier'] || 'default').catch(console.error);
        res.json({ transcription: cleanTranscription });
    }
    catch (err) {
        console.error('Notes Scanner Error:', err);
        const msg = err?.message?.toLowerCase() || '';
        const isTransientError = msg.includes('503') || msg.includes('unavailable') || msg.includes('429') || msg.includes('too many requests') || msg.includes('quota');
        res.status(isTransientError ? 429 : 500).json({
            error: isTransientError
                ? 'The AI service is currently experiencing high demand or rate limits. Please try again in a moment.'
                : err.message,
        });
    }
});
router.post('/ocr-math', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 30, maxConcurrent: 5 }), upload.single('file'), async (req, res) => {
    try {
        let base64Data = '';
        let effectiveMime = 'image/jpeg';
        const rawMode = String(req.body?.mode || 'math').trim();
        const mode = rawMode === 'graph' ? 'graph' : 'math';
        if (req.file) {
            base64Data = req.file.buffer.toString('base64');
            effectiveMime = (0, mathSolver_1.normalizeVisionMime)(req.file.mimetype);
        }
        else if (typeof req.body?.imageBase64 === 'string' && req.body.imageBase64.trim()) {
            const parsed = (0, mathSolver_1.extractRawBase64AndMime)(req.body.imageBase64, req.body?.mimeType);
            base64Data = parsed.data;
            effectiveMime = parsed.mimeType;
        }
        if (!base64Data) {
            return res.status(400).json({ error: 'Please provide an image to extract mathematical text.' });
        }
        const ocrPrompt = (0, mathSolver_1.buildMathOcrPrompt)(mode);
        const dataUrl = `data:${effectiveMime};base64,${base64Data}`;
        let extractedText = '';
        let providerUsed = '';
        // 1. Mistral Vision (ministral-14b-latest / ministral-8b-latest)
        if (!extractedText && process.env.MISTRAL_API_KEY) {
            for (const model of aiModels_1.MISTRAL_VISION_MODELS) {
                try {
                    const mRes = await fetch('https://api.mistral.ai/v1/chat/completions', {
                        method: 'POST',
                        signal: AbortSignal.timeout(10000),
                        headers: {
                            Authorization: `Bearer ${process.env.MISTRAL_API_KEY}`,
                            'Content-Type': 'application/json',
                        },
                        body: JSON.stringify({
                            model,
                            temperature: 0.1,
                            max_tokens: 1800,
                            messages: [
                                {
                                    role: 'user',
                                    content: [
                                        { type: 'text', text: ocrPrompt },
                                        { type: 'image_url', image_url: dataUrl },
                                    ],
                                },
                            ],
                        }),
                    });
                    if (mRes.ok) {
                        const mData = await mRes.json();
                        const content = mData.choices?.[0]?.message?.content?.trim();
                        if (content) {
                            extractedText = (0, mathSolver_1.cleanExtractedMathText)(content);
                            providerUsed = `mistral:${model}`;
                            break;
                        }
                    }
                }
                catch (err) {
                    console.warn(`[Backend OcrMath] Mistral ${model} failed:`, err?.message || err);
                }
            }
        }
        // 2. OpenRouter Vision (google/gemini-2.5-flash-lite & google/gemini-2.5-flash)
        if (!extractedText && process.env.OPENROUTER_API_KEY) {
            for (const model of aiModels_1.OPENROUTER_CANDIDATE_MODELS) {
                try {
                    const orRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                        method: 'POST',
                        signal: AbortSignal.timeout(10000),
                        headers: {
                            Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
                            'Content-Type': 'application/json',
                        },
                        body: JSON.stringify({
                            model,
                            temperature: 0.1,
                            max_tokens: 1500,
                            messages: [
                                {
                                    role: 'user',
                                    content: [
                                        { type: 'text', text: ocrPrompt },
                                        { type: 'image_url', image_url: { url: dataUrl } },
                                    ],
                                },
                            ],
                        }),
                    });
                    if (orRes.ok) {
                        const orData = await orRes.json();
                        const content = orData.choices?.[0]?.message?.content?.trim();
                        if (content) {
                            extractedText = (0, mathSolver_1.cleanExtractedMathText)(content);
                            providerUsed = `openrouter:${model}`;
                            break;
                        }
                    }
                }
                catch (err) {
                    console.warn(`[Backend OcrMath] OpenRouter ${model} failed:`, err?.message || err);
                }
            }
        }
        // 3. Direct Google Gemini Vision fallback
        if (!extractedText && process.env.GEMINI_API_KEY) {
            const genAI = new generative_ai_1.GoogleGenerativeAI(process.env.GEMINI_API_KEY);
            for (const modelName of aiModels_1.GEMINI_CANDIDATE_MODELS) {
                try {
                    const model = genAI.getGenerativeModel({
                        model: modelName,
                        generationConfig: { temperature: 0.1, maxOutputTokens: 1800 },
                    });
                    const result = await model.generateContent([
                        ocrPrompt,
                        { inlineData: { data: base64Data, mimeType: effectiveMime } },
                    ]);
                    const text = result.response.text()?.trim();
                    if (text) {
                        extractedText = (0, mathSolver_1.cleanExtractedMathText)(text);
                        providerUsed = `gemini:${modelName}`;
                        break;
                    }
                }
                catch (err) {
                    console.warn(`[Backend OcrMath] Gemini ${modelName} failed:`, err?.message || err);
                }
            }
        }
        if (!extractedText) {
            return res.status(422).json({
                error: 'Could not extract mathematical text from image. Please ensure the image is clear and well-lit.',
            });
        }
        return res.json({
            success: true,
            extractedText,
            provider: providerUsed,
        });
    }
    catch (err) {
        console.error('[Backend OcrMath] Error:', err);
        return res.status(500).json({ error: 'Failed to extract mathematical text from image' });
    }
});
router.post('/ask', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 20, maxConcurrent: 3 }), async (req, res) => {
    const { feature, payload, priority, identifiers } = req.body;
    if (!feature || !payload)
        return res.status(400).json({ error: 'Missing feature or payload' });
    // Manually check quota
    const modelTier = req.body?.model_tier || req.headers?.['x-model-tier'] || 'default';
    const hasQuota = await (0, quota_1.checkUserQuota)(req.user.id, feature, modelTier);
    if (!hasQuota.allowed) {
        return res.status(429).json({ error: 'Insufficient credits or quota', details: hasQuota.reason });
    }
    // Fetch user settings
    let userSettings = null;
    let userProfile = null;
    try {
        const { supabaseAsUser } = await Promise.resolve().then(() => __importStar(require('../lib/supabase')));
        const supabase = supabaseAsUser(req.user.jwt);
        const [settingsRes, profileRes] = await Promise.all([
            supabase.from('user_settings').select('*').eq('user_id', req.user.id).maybeSingle(),
            supabase.from('profiles').select('tutor_name, tutor_personality, degree_programme, faculty').eq('id', req.user.id).maybeSingle(),
        ]);
        if (settingsRes.data)
            userSettings = settingsRes.data;
        if (profileRes.data)
            userProfile = profileRes.data;
    }
    catch (err) {
        console.error('Failed to fetch user settings for AI:', err);
    }
    const parsedGrounding = payload.grounding
        ? aiTutor_1.TutorGroundingSchema.safeParse(payload.grounding)
        : null;
    let enrichedPayload = {
        ...payload,
        temperature: payload.temperature ?? (feature === 'chat_message' ? 0.55 : undefined),
    };
    const isTutorRequest = feature === 'chat_message' || feature === 'ai-tutor';
    const resolvedTutorName = payload.tutorName || userSettings?.ai_tutor_name || userProfile?.tutor_name || 'Alex';
    const resolvedTutorPersonality = payload.tutorPersonality || userSettings?.ai_personality || userProfile?.tutor_personality || 'encouraging';
    const resolvedTutorTone = payload.tutorTone || userSettings?.ai_tone || 'academic';
    const defaultStudentConfig = {
        personality: resolvedTutorPersonality,
        readingLevel: userSettings?.ai_reading_level || 'undergraduate',
        tone: resolvedTutorTone,
        learningStyle: userSettings?.learning_style || 'active',
        language: userSettings?.language || 'English',
    };
    let groundingSources = [];
    if (parsedGrounding?.success) {
        const g = parsedGrounding.data;
        const rawMsgs = Array.isArray(payload.messages) ? payload.messages : [];
        const latestQ = [...rawMsgs].reverse().find((m) => m?.role === 'user')?.content ||
            payload.prompt ||
            '';
        const chunks = (0, aiTutor_1.retrieveRelevantSlideChunks)(String(latestQ), g.slides || [], g.currentSlideNumber, 4);
        groundingSources = (g.slides || [])
            .map((s, idx) => ({
            slideNumber: s.slide_number ?? idx + 1,
            text: `${s.raw_text || ''} ${s.explanation || ''}`.trim(),
        }))
            .filter((s) => s.text.length > 0);
        enrichedPayload = {
            ...enrichedPayload,
            systemPrompt: (0, aiTutor_1.buildGroundedTutorPrompt)({
                tutorName: resolvedTutorName,
                tutorPersonality: resolvedTutorPersonality,
                courseContext: g.courseContext,
                currentSlideNumber: g.currentSlideNumber,
                currentSlideText: g.currentSlideText,
                currentSlideExplanation: g.currentSlideExplanation,
                retrievedChunks: chunks,
                studentConfig: g.studentConfig ?? defaultStudentConfig,
                commandMode: g.commandMode ?? (0, aiTutor_1.detectTutorCommandMode)(String(latestQ)),
            }),
        };
    }
    else if (isTutorRequest) {
        const rawMsgs = Array.isArray(payload.messages) ? payload.messages : [];
        const latestQ = [...rawMsgs].reverse().find((m) => m?.role === 'user')?.content ||
            payload.prompt ||
            '';
        const courseContext = userProfile?.degree_programme
            ? `${userProfile.degree_programme} · Faculty of ${userProfile.faculty || 'Academic Studies'}`
            : 'University Degree Studies';
        enrichedPayload = {
            ...enrichedPayload,
            systemPrompt: (0, aiTutor_1.buildGroundedTutorPrompt)({
                tutorName: resolvedTutorName,
                tutorPersonality: resolvedTutorPersonality,
                courseContext,
                retrievedChunks: [],
                studentConfig: defaultStudentConfig,
                commandMode: (0, aiTutor_1.detectTutorCommandMode)(String(latestQ)),
            }),
        };
    }
    const aiReq = {
        task: payload.stream ? 'streaming' : 'batch_text',
        feature,
        payload: enrichedPayload,
        userSettings,
        userId: req.user.id,
        priority: priority || 'medium',
        identifiers
    };
    try {
        const response = await (0, router_1.routeRequest)(aiReq);
        // Deduct quota asynchronously
        (0, quota_1.consumeUserQuota)(aiReq.userId, aiReq.feature, req.body?.model_tier || req.headers?.['x-model-tier'] || 'default').catch(console.error);
        // For streaming like the calculator feature, the provider might return a stream object
        if (payload.stream && response.result?.tee) {
            res.setHeader('Content-Type', 'text/event-stream');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Connection', 'keep-alive');
            for await (const chunk of response.result) {
                res.write(`data: ${JSON.stringify(chunk.choices[0]?.delta || {})}\n\n`);
            }
            res.write('data: [DONE]\n\n');
            return res.end();
        }
        if (feature === 'chat_message' && response.result) {
            const validSlides = groundingSources
                .map((s) => s.slideNumber)
                .filter((n) => typeof n === 'number');
            const cleanTutorText = (raw) => {
                const cleaned = (0, aiTutor_1.sanitizeTutorResponse)(raw);
                return validSlides.length > 0
                    ? (0, groundingVerifier_1.stripPhantomSlideCitations)(cleaned, validSlides)
                    : cleaned;
            };
            if (typeof response.result === 'string') {
                response.result = cleanTutorText(response.result);
            }
            else if (response.result?.choices?.[0]?.message?.content) {
                response.result.choices[0].message.content = cleanTutorText(String(response.result.choices[0].message.content));
            }
        }
        res.json(response);
    }
    catch (err) {
        res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
// For specific routes that use the middleware strictly:
router.post('/calculator', (0, quotaGuard_1.withAIQuota)('calculator'), async (req, res) => {
    const { problem = '', subject = 'Mathematics', level = 'Undergraduate' } = req.body || {};
    if (!String(problem).trim()) {
        return res.status(400).json({ error: 'Problem text is required' });
    }
    const aiReq = {
        task: 'streaming',
        feature: 'calculator',
        payload: { prompt: String(problem), subject, level, stream: true },
        userId: req.user.id,
        priority: 'high'
    };
    try {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        let fullText = '';
        try {
            const response = await (0, router_1.routeRequest)(aiReq);
            (0, quota_1.consumeUserQuota)(aiReq.userId, aiReq.feature, req.body?.model_tier || req.headers?.['x-model-tier'] || 'default').catch(console.error);
            if (typeof response.result === 'string') {
                fullText = response.result;
                res.write(`data: ${JSON.stringify({ text: fullText })}\n\n`);
            }
            else if (response.result && Symbol.asyncIterator in response.result) {
                for await (const chunk of response.result) {
                    const delta = chunk?.choices?.[0]?.delta?.content || '';
                    if (delta) {
                        fullText += delta;
                        res.write(`data: ${JSON.stringify({ text: delta })}\n\n`);
                    }
                }
            }
        }
        catch (providerErr) {
            console.warn('[Backend /calculator] Provider failed, trying CAS fallback:', providerErr);
            const cas = (0, mathSolver_1.tryDeterministicMathSolve)(String(problem), {
                compile: mathjs_1.compile,
                derivative: mathjs_1.derivative,
                evaluate: mathjs_1.evaluate,
                format: mathjs_1.format,
                lusolve: mathjs_1.lusolve,
                simplify: mathjs_1.simplify,
            });
            if (cas) {
                fullText = cas.markdown;
                res.write(`data: ${JSON.stringify({ text: fullText })}\n\n`);
            }
            else {
                try {
                    const cleaned = String(problem)
                        .replace(/^(?:calculate|evaluate|what\s+is|solve|find|compute)\s+/i, '')
                        .replace(/[?=]+$/, '')
                        .trim();
                    const evalResult = (0, mathjs_1.evaluate)(cleaned);
                    if (evalResult !== undefined && evalResult !== null) {
                        const formattedResult = (0, mathjs_1.format)(evalResult, { precision: 12 });
                        fullText = `### Computed Result\n\n$$\n${cleaned} = ${formattedResult}\n$$\n\n**Answer:** **${formattedResult}**`;
                        res.write(`data: ${JSON.stringify({ text: fullText })}\n\n`);
                    }
                    else {
                        fullText = `### Problem\n\n**Question:** ${String(problem).trim()}\n\nAI computation providers were unreachable or timed out. Please enter algebraic expressions (e.g., \`2x + 5 = 15\` or \`derivative of x^2\`) for immediate verified step-by-step computation.`;
                        res.write(`data: ${JSON.stringify({ text: fullText })}\n\n`);
                    }
                }
                catch {
                    fullText = `### Problem\n\n**Question:** ${String(problem).trim()}\n\nAI computation providers were unreachable or timed out. Please enter algebraic expressions (e.g., \`2x + 5 = 15\` or \`derivative of x^2\`) for immediate verified step-by-step computation.`;
                    res.write(`data: ${JSON.stringify({ text: fullText })}\n\n`);
                }
            }
        }
        if (fullText.trim()) {
            res.write(`data: ${JSON.stringify({ finalText: (0, mathSolver_1.sanitizeMathResponse)(fullText) })}\n\n`);
        }
        else {
            res.write(`data: ${JSON.stringify({ error: 'Empty response from solver' })}\n\n`);
        }
        res.write('data: [DONE]\n\n');
        res.end();
    }
    catch (err) {
        if (!res.headersSent) {
            return res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
        }
        res.write(`data: ${JSON.stringify({ error: 'Failed to solve mathematical problem' })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
    }
});
// /explain is called on every slide view — allow 60 req/min per user, 4 concurrent.
// (A student viewing 20 slides quickly should not hit a 429.)
router.post('/explain', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 60, maxConcurrent: 4 }), (0, quotaGuard_1.withAIQuota)('slide_explanation'), async (req, res) => {
    try {
        const { slideText, slideNumber, level, courseContext, visionExplanation, imageUrl, mode, prevSlideText, nextSlideText } = req.body;
        // Sanitize fallback error strings so they don't corrupt the prompt
        const cleanSlideText = (slideText && slideText !== 'Text extraction failed.') ? slideText : '';
        const cleanVisionEx = (visionExplanation && visionExplanation !== 'Explanation pending.') ? visionExplanation : '';
        const isSubstantiveSlideText = cleanSlideText.trim().length > 25 && !/^slide\s*\d+$/i.test(cleanSlideText.trim()) && !/^\d+$/.test(cleanSlideText.trim());
        const hasRealImage = Boolean(imageUrl && imageUrl !== 'https://example.com/placeholder.png' && !imageUrl.includes('placeholder'));
        let levelPrompt = 'standard university level';
        if (level === 'ELI5')
            levelPrompt = 'a high school student with no prior knowledge (ELI5). Use simple analogies.';
        if (level === 'Med')
            levelPrompt = 'a typical undergraduate student taking this module. Focus on core concepts.';
        if (level === 'Expert')
            levelPrompt = 'an expert level. Dive deep into the technical nuances, advanced terminology, and underlying mechanisms.';
        let tutorName = "Uni";
        let tutorPersonality = "neutral";
        let tone = "academic";
        let language = "en";
        let readingLevel = "intermediate";
        const { supabaseAsUser } = await Promise.resolve().then(() => __importStar(require('../lib/supabase')));
        const supabase = supabaseAsUser(req.user.jwt);
        const { data: settings } = await supabase.from('user_settings').select('*').eq('user_id', req.user.id).single();
        if (settings) {
            if (settings.ai_tutor_name)
                tutorName = settings.ai_tutor_name;
            if (settings.ai_personality)
                tutorPersonality = settings.ai_personality;
            if (settings.ai_tone)
                tone = settings.ai_tone;
            if (settings.language)
                language = settings.language;
            if (settings.ai_reading_level)
                readingLevel = settings.ai_reading_level;
        }
        const systemPrompt = `You are an expert university AI tutor named ${tutorName}. You are known for being ${tutorPersonality}.`;
        const prompt = `
You are an expert university AI tutor named ${tutorName}. You are known for being ${tutorPersonality}.
The student is studying the course: "${courseContext}".
${slideNumber ? `You are currently explaining SLIDE ${slideNumber}.` : ''}

${mode === 'story'
            ? 'Your task is to explain the following slide content to them by rewriting the concept as a short, engaging narrative story. Characters should represent variables or concepts, conflicts represent opposing forces, and the resolution represents the solution. Do not include a standard academic explanation; only tell the story.'
            : mode === 'conceptual'
                ? 'Your task is to explain the following theory, definitions, diagrams, or descriptive content from the slide. Start with a real-world analogy the student will recognise. Give the academic definition after the analogy. Explain WHY the concept exists — what problem it solves. Give one concrete example. End with exam-likely phrasing of the concept.'
                : 'Your task is to explain the following slide content to them.'}

CRITICAL SLIDE FOCUS DIRECTIVE:
Your explanation MUST concentrate strictly and solely on the specific content, bullet points, formulas, and diagrams presented on THIS slide (Slide ${slideNumber || 'current'}).
Do NOT give a generic course introduction if this slide covers specific objectives or topics.
Do NOT bleed into or summarize concepts that belong to other slides.

Accessibility Overrides for this user:
- Reading Complexity: ${readingLevel}
- Tone: ${tone}
- Language: You MUST respond in this language code: ${language}.

${cleanSlideText ? `Slide Content (Extracted Text):\n"${cleanSlideText}"` : ''}

${(cleanSlideText && cleanSlideText.split(' ').length < 20 && !cleanVisionEx && !imageUrl) ? `
**GAP FILLER MODE TRIGGERED**:
The text on this slide is extremely sparse (under 20 words) and no image is available. You must infer what the missing content should be based on the surrounding context.
Previous Slide Text: "${prevSlideText || 'None available'}"
Next Slide Text: "${nextSlideText || 'None available'}"

Write a dedicated section at the bottom of your explanation titled "### Gap Fill". In this section, provide the detailed content, context, and steps that are implied but missing from the sparse slide text. Use the surrounding slides to deduce what the lecturer meant to explain here.
` : ''}

${cleanVisionEx ? `Visual Context & Details (from AI Vision Model viewing the slide image):
"${cleanVisionEx}"
Use this visual context to enrich your explanation if it mentions charts, diagrams, or pictures.` : ''}

Format your response in clean Markdown. For mathematical expressions, use $ for inline math and $$ for block math equations. Do not use HTML tags. 
Provide a clear, engaging explanation adapted to their Reading Complexity. Highlight key terms using markdown bold (**term**).
Keep it concise enough to fit in a sidebar pane (max 300 words).

CRITICAL COPY CONSTRAINTS (Human Voice Only):
- DO NOT use AI filler words (e.g., delve, robust, seamless, leverage, journey, "in today's fast-paced world", "supercharge", "elevate").
- DO NOT use rhetorical questions (e.g., "Ready to dive in?").
- DO NOT use exclamation marks.
- DO NOT use em-dashes ("—" or "--"). Use commas or separate sentences instead.
- DO NOT use rule-of-three adjective stacks (e.g., "fast, reliable, and secure").
- Write like a smart, knowledgeable human explaining a concept to a friend. Use verbs over nouns, concrete over abstract.
- Do not introduce yourself, do not apologize, and do not say "Here is an explanation." Just start the explanation immediately.
`;
        try {
            // Send SSE headers immediately so the browser receives an instant connection (0-20ms TTFB)
            res.setHeader('Content-Type', 'text/event-stream');
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no');
            if (typeof res.flushHeaders === 'function') {
                res.flushHeaders();
            }
            let fullText = '';
            // Fast-path 1: Stream from Groq (ultra-low latency ~200ms) only when substantive text or vision context exists
            // (If the slide only has a page number like "Slide 12", skip text-only Groq and stream from Gemini Vision)
            if (process.env.GROQ_API_KEY && (isSubstantiveSlideText || cleanVisionEx || !hasRealImage)) {
                try {
                    const groq = new groq_sdk_1.default({ apiKey: process.env.GROQ_API_KEY });
                    const groqStream = await groq.chat.completions.create({
                        model: aiModels_1.GROQ_SMART_MODELS[0] || 'qwen/qwen3.8-27b',
                        messages: [
                            { role: 'system', content: systemPrompt },
                            { role: 'user', content: prompt }
                        ],
                        stream: true,
                        temperature: 0.55,
                    });
                    for await (const chunk of groqStream) {
                        const delta = chunk.choices[0]?.delta?.content || '';
                        if (delta) {
                            fullText += delta;
                            res.write(`data: ${JSON.stringify(delta)}\n\n`);
                        }
                    }
                }
                catch (groqFastErr) {
                    const is429 = groqFastErr?.status === 429 || groqFastErr?.message?.includes('429') || groqFastErr?.message?.toLowerCase().includes('rate limit');
                    if (is429) {
                        console.warn('[AI Explain] Groq fast-path rate limited (429), skipping to Gemini.');
                    }
                    else {
                        console.warn('[AI Explain] Groq fast-path notice, trying next provider:', groqFastErr?.message || groqFastErr);
                    }
                }
            }
            // Path 2: If Groq didn't yield text, prepare Vision parts (on-demand image fetch) and stream from Gemini Vision
            if (!fullText && process.env.GEMINI_API_KEY) {
                try {
                    const parts = [{ text: prompt }];
                    if (imageUrl && imageUrl !== 'https://example.com/placeholder.png') {
                        try {
                            const imageRes = await fetch(imageUrl);
                            if (imageRes.ok) {
                                const arrayBuffer = await imageRes.arrayBuffer();
                                const base64 = Buffer.from(arrayBuffer).toString('base64');
                                let mimeType = imageRes.headers.get('content-type') || 'image/png';
                                mimeType = mimeType.split(';')[0];
                                parts.push({
                                    inlineData: {
                                        data: base64,
                                        mimeType: mimeType
                                    }
                                });
                            }
                        }
                        catch (err) {
                            console.error("Failed to fetch image for Gemini vision processing:", err);
                        }
                    }
                    const genAI = new generative_ai_1.GoogleGenerativeAI(process.env.GEMINI_API_KEY);
                    for (const modelName of GEMINI_VISION_MODELS) {
                        try {
                            const model = genAI.getGenerativeModel({ model: modelName });
                            const streamResult = await model.generateContentStream({ contents: [{ role: 'user', parts }] });
                            for await (const chunk of streamResult.stream) {
                                const chunkText = chunk.text();
                                if (chunkText) {
                                    fullText += chunkText;
                                    res.write(`data: ${JSON.stringify(chunkText)}\n\n`);
                                }
                            }
                            if (fullText)
                                break; // Successful stream
                        }
                        catch (modelErr) {
                            console.warn(`[AI Explain] Gemini model ${modelName} stream notice:`, modelErr?.message || modelErr);
                            if (modelErr?.message?.includes('403') || modelErr?.message?.includes('Permission denied')) {
                                break; // Key lacks permission on service; skip rest of Gemini models immediately
                            }
                        }
                    }
                }
                catch (geminiErr) {
                    console.warn('[AI Explain] Gemini vision streaming notice:', geminiErr?.message || geminiErr);
                }
            }
            // Path 3: OpenRouter streaming fallback (meta-llama/llama-3.3-70b-instruct or qwen/qwen-2.5-72b-instruct)
            if (!fullText && process.env.OPENROUTER_API_KEY) {
                try {
                    const orRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                        method: 'POST',
                        headers: {
                            'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
                            'Content-Type': 'application/json',
                        },
                        body: JSON.stringify({
                            model: aiModels_1.OPENROUTER_CANDIDATE_MODELS[0] || 'meta-llama/llama-3.3-70b-instruct',
                            messages: [
                                { role: 'system', content: systemPrompt },
                                { role: 'user', content: prompt }
                            ],
                            stream: true,
                        }),
                    });
                    if (orRes.ok && orRes.body) {
                        const reader = orRes.body.getReader();
                        const decoder = new TextDecoder();
                        let orBuffer = '';
                        while (true) {
                            const { value, done } = await reader.read();
                            if (done)
                                break;
                            orBuffer += decoder.decode(value, { stream: true });
                            const lines = orBuffer.split('\n\n');
                            orBuffer = lines.pop() || '';
                            for (const line of lines) {
                                const trimmed = line.trim();
                                if (!trimmed.startsWith('data: '))
                                    continue;
                                const dataStr = trimmed.slice(6);
                                if (dataStr === '[DONE]')
                                    break;
                                try {
                                    const parsed = JSON.parse(dataStr);
                                    const delta = parsed.choices?.[0]?.delta?.content || '';
                                    if (delta) {
                                        fullText += delta;
                                        res.write(`data: ${JSON.stringify(delta)}\n\n`);
                                    }
                                }
                                catch { }
                            }
                        }
                    }
                }
                catch (orErr) {
                    console.warn('[AI Explain] OpenRouter streaming error:', orErr);
                }
            }
            // Path 4: Secondary Groq attempt (try remaining GROQ_SMART_MODELS in order)
            if (!fullText && process.env.GROQ_API_KEY) {
                for (let gi = 1; gi < Math.min(aiModels_1.GROQ_SMART_MODELS.length, 3); gi++) {
                    try {
                        const groq = new groq_sdk_1.default({ apiKey: process.env.GROQ_API_KEY });
                        const groqStream = await groq.chat.completions.create({
                            model: aiModels_1.GROQ_SMART_MODELS[gi] || 'openai/gpt-oss-120b',
                            messages: [
                                { role: 'system', content: systemPrompt },
                                { role: 'user', content: prompt }
                            ],
                            stream: true,
                            temperature: 0.55,
                        });
                        for await (const chunk of groqStream) {
                            const delta = chunk.choices[0]?.delta?.content || '';
                            if (delta) {
                                fullText += delta;
                                res.write(`data: ${JSON.stringify(delta)}\n\n`);
                            }
                        }
                        if (fullText)
                            break;
                    }
                    catch (groqFallbackErr) {
                        const is429 = groqFallbackErr?.status === 429 || groqFallbackErr?.message?.includes('429');
                        console.error(`[AI Explain] Groq fallback model[${gi}] error${is429 ? ' (rate limited)' : ''}:`, groqFallbackErr?.message || groqFallbackErr);
                    }
                }
            }
            if (!fullText) {
                fullText = `### Explanation (Slide ${slideNumber || 'Overview'})\n\n${cleanSlideText || 'Please review the slide material. If math or diagrams are present, make sure the slide image is clear.'}`;
                res.write(`data: ${JSON.stringify(fullText)}\n\n`);
            }
            res.write('data: [DONE]\n\n');
            res.end();
            (0, quota_1.consumeUserQuota)(req.user.id, 'slide_explanation', req.body?.model_tier || req.headers?.['x-model-tier'] || 'default').catch(console.error);
        }
        catch (err) {
            console.error('Gemini API Error:', err);
            if (!res.headersSent) {
                res.setHeader('Content-Type', 'text/event-stream');
                res.setHeader('Cache-Control', 'no-cache');
                res.setHeader('Connection', 'keep-alive');
            }
            res.write(`data: ${JSON.stringify(`\n\n### Slide Overview\n\n${cleanSlideText || 'Please review the slide material.'}`)}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
        }
    }
    catch (outerErr) {
        console.error("CRITICAL ROUTE ERROR:", outerErr);
        if (!res.headersSent)
            res.status(500).json({ error: outerErr.message, stack: outerErr.stack });
    }
});
// --- Wellbeing AI Endpoints ---
router.get('/motivational-quote', async (req, res) => {
    try {
        // 1. Fetch user calendar events for context
        const { data: upcomingExams } = await supabase_1.supabaseAdmin
            .from('calendar_events')
            .select('*')
            .eq('user_id', req.user.id)
            .eq('type', 'exam')
            .gte('date', new Date().toISOString().split('T')[0])
            .order('date', { ascending: true })
            .limit(3);
        // 2. Fetch user effort stats for context
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
        const { data: sessions } = await supabase_1.supabaseAdmin
            .from('study_sessions')
            .select('duration_minutes')
            .eq('user_id', req.user.id)
            .eq('status', 'completed')
            .gte('created_at', sevenDaysAgo.toISOString());
        const totalMinutes = sessions?.reduce((a, c) => a + (c.duration_minutes || 0), 0) || 0;
        const prompt = `Generate a short, single-sentence motivational quote for a university student.
Context:
- Upcoming exams: ${upcomingExams?.length ? upcomingExams.map((e) => e.title).join(', ') : 'None scheduled'}
- Study effort this week: ${totalMinutes} minutes
The quote must reference their actual situation naturally (e.g. "You have an Engineering exam in 8 days and your effort this week shows you are building real momentum."). Do NOT use generic quotes.`;
        const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: aiModels_1.GROQ_SMART_MODELS[0],
                messages: [
                    { role: 'system', content: 'You are an inspiring academic coach.' },
                    { role: 'user', content: prompt }
                ]
            })
        });
        if (!groqRes.ok)
            throw new Error('Groq failed');
        const data = await groqRes.json();
        const quote = data.choices?.[0]?.message?.content?.replace(/["']/g, '') || "Keep pushing forward, you're doing great!";
        res.json({ quote });
    }
    catch (err) {
        console.error('Motivational Quote Error:', err);
        res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
router.post('/study-break', (0, quotaGuard_1.withAIQuota)('break_suggestion'), async (req, res) => {
    try {
        const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: aiModels_1.GROQ_SMART_MODELS[0],
                messages: [
                    { role: 'system', content: 'You suggest highly practical, specific 5-minute study breaks to prevent burnout.' },
                    { role: 'user', content: 'I just finished a 25-minute pomodoro study session. Suggest one specific, actionable 5-minute break activity (e.g. physical movement, visual rest). Keep it under 2 sentences.' }
                ]
            })
        });
        if (!groqRes.ok)
            throw new Error('Groq failed');
        const data = await groqRes.json();
        const suggestion = data.choices?.[0]?.message?.content || "Take a 5-minute walk and drink some water.";
        res.json({ suggestion });
    }
    catch (err) {
        res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
router.post('/anxiety-response', (0, quotaGuard_1.withAIQuota)('chat_message'), async (req, res) => {
    try {
        const { feeling } = req.body;
        const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: aiModels_1.GROQ_SMART_MODELS[0],
                messages: [
                    { role: 'system', content: 'You are a supportive academic coach helping students with pre-exam anxiety.' },
                    { role: 'user', content: `I have an exam tomorrow and I am feeling: ${feeling}. Suggest one specific, quick technique (like box breathing or positive visualization) to help me right now. Keep it under 3 sentences and very supportive.` }
                ]
            })
        });
        if (!groqRes.ok)
            throw new Error('Groq failed');
        const data = await groqRes.json();
        const suggestion = data.choices?.[0]?.message?.content || "Take a deep breath. You have prepared for this, and you can handle whatever comes tomorrow.";
        res.json({ suggestion });
    }
    catch (err) {
        res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
router.post('/grade-essay', async (req, res) => {
    try {
        const { z } = await Promise.resolve().then(() => __importStar(require('zod')));
        const GradeEssaySchema = z.object({
            prompt: z.string().trim().max(4000).optional(),
            essay: z.string().trim().min(50, 'Essay is too short to grade (minimum 50 characters)').max(30000),
        });
        const parsedInput = GradeEssaySchema.safeParse(req.body);
        if (!parsedInput.success) {
            return res.status(400).json({ error: parsedInput.error.issues[0]?.message || 'Invalid essay payload' });
        }
        const essay = parsedInput.data.essay;
        const prompt = parsedInput.data.prompt || 'General University Essay';
        const { chatCompletionWithFallback } = await Promise.resolve().then(() => __importStar(require('../lib/ai/safeGroq')));
        const { buildEssayGraderPrompt, buildPerfectEssayRewritePrompt, parseEssayReportJson, normalizeEssayReport, buildDeterministicEssayReport, } = await Promise.resolve().then(() => __importStar(require('../../../shared/lib/essayGrader')));
        const systemPrompt = buildEssayGraderPrompt(prompt, essay);
        let parsed = null;
        try {
            const rawJson = await chatCompletionWithFallback({
                messages: [{ role: 'user', content: systemPrompt }],
                response_format: { type: 'json_object' },
                max_tokens: 4096,
            });
            parsed = parseEssayReportJson(rawJson);
        }
        catch (aiErr) {
            console.warn('AI completion failed on backend essay grading, using fallback report:', aiErr instanceof Error ? aiErr.message : aiErr);
        }
        if (parsed) {
            const existingPerfect = typeof parsed.perfect_essay === 'string' ? parsed.perfect_essay.trim() : '';
            if (existingPerfect.length < 120) {
                try {
                    const weaknesses = Array.isArray(parsed.weaknesses) ? parsed.weaknesses.map((w) => String(w)) : [];
                    const grammarFeedback = typeof parsed.grammar === 'string' ? parsed.grammar : undefined;
                    const rewritten = await chatCompletionWithFallback({
                        messages: [{ role: 'user', content: buildPerfectEssayRewritePrompt(prompt, essay, weaknesses, grammarFeedback) }],
                        max_tokens: 4096,
                    });
                    if (rewritten && rewritten.trim().length >= 120) {
                        parsed.perfect_essay = rewritten.trim();
                    }
                }
                catch (rewriteErr) {
                    console.warn('Second-pass 100/100 essay rewrite failed:', rewriteErr instanceof Error ? rewriteErr.message : rewriteErr);
                }
            }
        }
        const finalReport = parsed
            ? normalizeEssayReport(parsed, prompt, essay)
            : buildDeterministicEssayReport(prompt, essay);
        res.json({ success: true, report: finalReport });
    }
    catch (err) {
        console.error('Backend essay grading error:', err);
        res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
// ---------------------------------------------------------------------------
// UniLecture Live — AI lecturer narration, checkpoints, Q&A, TTS, logging.
// Narration scripts are generated grounded in slide text + slide image and
// delivered as structured JSON the Live player speaks via TTS.
// ---------------------------------------------------------------------------
const NarrateSlideSchema = zod_1.z.object({
    slideText: zod_1.z.string().max(12000).optional(),
    imageUrl: zod_1.z.string().max(2048).optional(),
    slideNumber: zod_1.z.number().int().min(1).max(10000).optional(),
    totalSlides: zod_1.z.number().int().min(1).max(10000).optional(),
    courseContext: zod_1.z.string().max(500).optional(),
    previousContext: zod_1.z.string().max(4000).optional(),
});
const NarrateCheckpointSchema = zod_1.z.object({
    slideText: zod_1.z.string().min(1).max(12000),
    imageUrl: zod_1.z.string().max(2048).optional(),
    courseContext: zod_1.z.string().max(500).optional(),
    slideNumber: zod_1.z.number().int().min(1).max(10000).optional(),
    nextSlideNumber: zod_1.z.number().int().min(1).max(10000).optional(),
});
const NarrateAskSchema = zod_1.z.object({
    question: zod_1.z.string().min(1).max(2000),
    slideText: zod_1.z.string().max(12000).optional(),
    imageUrl: zod_1.z.string().max(2048).optional(),
    courseContext: zod_1.z.string().max(500).optional(),
    slideNumber: zod_1.z.number().int().min(1).max(10000).optional(),
});
const NarrateGradeSchema = zod_1.z.object({
    question: zod_1.z.string().max(1000).optional(),
    acceptedAnswers: zod_1.z.array(zod_1.z.string().max(300)).max(10),
    userAnswer: zod_1.z.string().max(2000),
});
const TtsSchema = zod_1.z.object({
    text: zod_1.z.string().min(1).max(1200),
});
const LiveLectureSessionSchema = zod_1.z.object({
    lectureId: zod_1.z.string().uuid(),
    slideNumber: zod_1.z.number().int().min(0).max(100000).optional(),
    completedSlides: zod_1.z.number().int().min(0).max(100000).optional(),
    durationSeconds: zod_1.z.number().int().min(0).max(1000000).optional(),
    finished: zod_1.z.boolean().optional(),
});
const LiveLectureCheckpointLogSchema = zod_1.z.object({
    lectureId: zod_1.z.string().uuid(),
    slideNumber: zod_1.z.number().int().min(0).max(100000),
    question: zod_1.z.string().max(1000),
    userAnswer: zod_1.z.string().max(2000),
    passed: zod_1.z.boolean(),
});
function liveLectureGeminiKeys() {
    return [process.env.GEMINI_API_KEY, process.env.GEMINI_API_KEY_BACKUP].filter(Boolean);
}
async function fetchSlideImageBase64(imageUrl) {
    if (!imageUrl || !/^https:\/\//i.test(imageUrl))
        return null;
    try {
        const res = await fetch(imageUrl, { signal: AbortSignal.timeout(15000) });
        if (!res.ok)
            return null;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength === 0 || buf.byteLength > 12 * 1024 * 1024)
            return null;
        const mimeType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
        return { data: buf.toString('base64'), mimeType: mimeType || 'image/jpeg' };
    }
    catch {
        return null;
    }
}
async function generateLiveLectureJson(prompt, image, maxOutputTokens = 2048) {
    const keys = liveLectureGeminiKeys();
    const models = Array.from(new Set(aiModels_1.GEMINI_CANDIDATE_MODELS)).slice(0, 3);
    for (let ki = 0; ki < keys.length; ki++) {
        const genAI = new generative_ai_1.GoogleGenerativeAI(keys[ki]);
        for (const modelName of models) {
            try {
                const model = genAI.getGenerativeModel({
                    model: modelName,
                    generationConfig: {
                        maxOutputTokens,
                        temperature: 0.55,
                        responseMimeType: 'application/json',
                    },
                });
                const parts = [{ text: prompt }];
                if (image)
                    parts.push({ inlineData: image });
                const res = await model.generateContent(parts);
                const raw = res.response.text();
                if (raw)
                    return { raw, provider: `gemini:${modelName}${ki > 0 ? ':backup-key' : ''}` };
            }
            catch (err) {
                console.warn(`[UniLecture] Gemini (${modelName}, key ${ki + 1}) notice:`, err?.message || err);
            }
        }
    }
    if (process.env.GROQ_API_KEY) {
        try {
            const groq = new groq_sdk_1.default({ apiKey: process.env.GROQ_API_KEY });
            const completion = await groq.chat.completions.create({
                model: aiModels_1.GROQ_SMART_MODELS[0] || 'qwen/qwen3.8-27b',
                temperature: 0.55,
                max_tokens: maxOutputTokens,
                messages: [{ role: 'user', content: prompt }],
                response_format: { type: 'json_object' },
            });
            const raw = completion.choices?.[0]?.message?.content || '';
            if (raw)
                return { raw, provider: `groq:${aiModels_1.GROQ_SMART_MODELS[0]}` };
        }
        catch (err) {
            console.warn('[UniLecture] Groq JSON notice:', err?.message || err);
        }
    }
    return null;
}
async function generateLiveLectureText(prompt, image) {
    const keys = liveLectureGeminiKeys();
    const models = Array.from(new Set(aiModels_1.GEMINI_CANDIDATE_MODELS)).slice(0, 3);
    for (let ki = 0; ki < keys.length; ki++) {
        const genAI = new generative_ai_1.GoogleGenerativeAI(keys[ki]);
        for (const modelName of models) {
            try {
                const model = genAI.getGenerativeModel({
                    model: modelName,
                    generationConfig: { maxOutputTokens: 512, temperature: 0.55 },
                });
                const parts = [{ text: prompt }];
                if (image)
                    parts.push({ inlineData: image });
                const res = await model.generateContent(parts);
                const text = res.response.text();
                if (text)
                    return { text, provider: `gemini:${modelName}${ki > 0 ? ':backup-key' : ''}` };
            }
            catch (err) {
                console.warn(`[UniLecture] Gemini text (${modelName}, key ${ki + 1}) notice:`, err?.message || err);
            }
        }
    }
    if (process.env.GROQ_API_KEY) {
        try {
            const groq = new groq_sdk_1.default({ apiKey: process.env.GROQ_API_KEY });
            const completion = await groq.chat.completions.create({
                model: aiModels_1.GROQ_SMART_MODELS[0] || 'qwen/qwen3.8-27b',
                temperature: 0.55,
                max_tokens: 512,
                messages: [{ role: 'user', content: prompt }],
            });
            const text = completion.choices?.[0]?.message?.content || '';
            if (text)
                return { text, provider: `groq:${aiModels_1.GROQ_SMART_MODELS[0]}` };
        }
        catch (err) {
            console.warn('[UniLecture] Groq text notice:', err?.message || err);
        }
    }
    return null;
}
function mapReadingLevelLabel(aiReadingLevel) {
    switch (String(aiReadingLevel || '').toLowerCase()) {
        case 'simplified':
        case 'beginner':
            return 'beginner undergraduate (Level 100 style, simple analogies)';
        case 'advanced':
            return 'advanced undergraduate (Level 400, technical trade-offs)';
        case 'expert':
            return 'expert undergraduate (Level 400+, deep mechanisms)';
        default:
            return 'intermediate undergraduate (Level 200-300)';
    }
}
async function loadLiveLecturePersonalization(userId) {
    let academicLevel = 'intermediate undergraduate (Level 200-300)';
    let tone = 'Scholarly and encouraging (Oxford/UPSA collegiate standard)';
    let learningStyle = null;
    try {
        const { data: settings } = await supabase_1.supabaseAdmin
            .from('user_settings')
            .select('ai_reading_level, ai_tone, learning_style')
            .eq('user_id', userId)
            .maybeSingle();
        if (settings) {
            academicLevel = mapReadingLevelLabel(settings.ai_reading_level);
            tone = settings.ai_tone === 'casual'
                ? 'Warm and conversational'
                : 'Scholarly and encouraging (Oxford/UPSA collegiate standard)';
            const style = String(settings.learning_style || '').toLowerCase();
            learningStyle = style === 'reading_writing' || style === 'auditory' ? 'verbal' : style === 'kinaesthetic' ? 'active' : style || null;
        }
    }
    catch {
        // Defaults apply; personalization is enrichment, never a hard dependency.
    }
    return { academicLevel, tone, learningStyle };
}
function quotaTier(req) {
    return req.body?.model_tier || req.headers?.['x-model-tier'] || 'default';
}
function cleanSpokenText(text) {
    return text
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/[*#_`>]/g, '')
        .replace(/\s*[—–]+\s*/g, ', ')
        .replace(/,\s*,/g, ',')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1200);
}
router.post('/narrate-slide', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 60, maxConcurrent: 4 }), (0, quotaGuard_1.withAIQuota)('live_lecture_narration'), async (req, res) => {
    const parsed = NarrateSlideSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: 'invalid_request', details: parsed.error.flatten() });
    }
    try {
        const { slideText, imageUrl, slideNumber, totalSlides, courseContext, previousContext } = parsed.data;
        const rawSlideText = typeof slideText === 'string' ? slideText.trim() : '';
        const cleanText = rawSlideText && rawSlideText !== 'Text extraction failed.' && rawSlideText.length > 25
            ? rawSlideText
            : '';
        const image = await fetchSlideImageBase64(imageUrl);
        if (!cleanText && !image) {
            return res.status(400).json({ error: 'slide_content_required', message: 'Slide text or image is required for narration.' });
        }
        const personalization = await loadLiveLecturePersonalization(req.user.id);
        const basePrompt = (0, lectureNarrator_1.buildSlideNarrationPrompt)({
            courseName: courseContext || null,
            academicLevel: personalization.academicLevel,
            learningStyle: personalization.learningStyle,
            tone: personalization.tone,
            slideNumber: slideNumber ?? null,
            totalSlides: totalSlides ?? null,
            slideText: cleanText,
            hasImage: Boolean(image),
            previousContext: previousContext ?? null,
        });
        let generated = await generateLiveLectureJson(basePrompt, image);
        let script = generated ? (0, lectureNarrator_1.parseNarrationPayload)(generated.raw) : null;
        let provider = generated?.provider || null;
        let verbatim = false;
        if (script && cleanText) {
            const spoken = script.segments.map((s) => s.text).join(' ');
            if ((0, lectureNarrator_1.detectVerbatimRead)(spoken, cleanText)) {
                verbatim = true;
                const retry = await generateLiveLectureJson(`${basePrompt}\n\nRETRY RULE: your previous draft copied slide bullets verbatim. Rewrite fully in your own spoken words; never copy a slide line.`, image);
                const retryScript = retry ? (0, lectureNarrator_1.parseNarrationPayload)(retry.raw) : null;
                if (retryScript) {
                    script = retryScript;
                    provider = retry?.provider || provider;
                    verbatim = (0, lectureNarrator_1.detectVerbatimRead)(script.segments.map((s) => s.text).join(' '), cleanText);
                }
            }
        }
        if (!script) {
            return res.status(502).json({ error: 'narration_generation_failed' });
        }
        (0, quota_1.consumeUserQuota)(req.user.id, 'live_lecture_narration', quotaTier(req)).catch(() => { });
        return res.json({ script, provider, verbatim });
    }
    catch (err) {
        console.error('[UniLecture] narrate-slide error:', err);
        return res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
router.post('/narrate-checkpoint', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 60, maxConcurrent: 3 }), (0, quotaGuard_1.withAIQuota)('live_lecture_narration'), async (req, res) => {
    const parsed = NarrateCheckpointSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: 'invalid_request', details: parsed.error.flatten() });
    }
    try {
        const { slideText, imageUrl, courseContext, slideNumber, nextSlideNumber } = parsed.data;
        const image = await fetchSlideImageBase64(imageUrl);
        const personalization = await loadLiveLecturePersonalization(req.user.id);
        const prompt = (0, lectureNarrator_1.buildCheckpointPrompt)({
            courseName: courseContext || null,
            academicLevel: personalization.academicLevel,
            slideText,
            slideNumber: slideNumber ?? null,
            nextSlideNumber: nextSlideNumber ?? null,
        });
        const generated = await generateLiveLectureJson(prompt, image, 1024);
        const checkpoint = generated ? (0, lectureNarrator_1.parseCheckpointPayload)(generated.raw) : null;
        if (!checkpoint) {
            return res.status(502).json({ error: 'checkpoint_generation_failed' });
        }
        (0, quota_1.consumeUserQuota)(req.user.id, 'live_lecture_narration', quotaTier(req)).catch(() => { });
        return res.json({ checkpoint, provider: generated.provider });
    }
    catch (err) {
        console.error('[UniLecture] narrate-checkpoint error:', err);
        return res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
router.post('/narrate-ask', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 60, maxConcurrent: 4 }), (0, quotaGuard_1.withAIQuota)('live_lecture_narration'), async (req, res) => {
    const parsed = NarrateAskSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: 'invalid_request', details: parsed.error.flatten() });
    }
    try {
        const { question, slideText, imageUrl, courseContext, slideNumber } = parsed.data;
        const image = await fetchSlideImageBase64(imageUrl);
        const persona = await loadLiveLecturePersonalization(req.user.id);
        const prompt = [
            'You are Professor Uni, answering a student who interrupted your live lecture to ask a question.',
            `Course: ${courseContext || 'this course'}. Student level: ${persona.academicLevel}. Tone: ${persona.tone}.`,
            slideNumber ? `Current slide: Slide ${slideNumber}.` : '',
            '',
            'SLIDE CONTENT (ground strictly in this):',
            String(slideText || '').slice(0, 6000) || '(see attached slide image)',
            '',
            `STUDENT QUESTION: ${question}`,
            '',
            'Answer in 2-4 short spoken sentences, plain text only (no markdown, no headings).',
            'If the question falls outside this slide, say so briefly and connect it back to the slide.',
        ].filter(Boolean).join('\n');
        const generated = await generateLiveLectureText(prompt, image);
        if (!generated) {
            return res.status(502).json({ error: 'answer_generation_failed' });
        }
        (0, quota_1.consumeUserQuota)(req.user.id, 'live_lecture_narration', quotaTier(req)).catch(() => { });
        return res.json({ answer: cleanSpokenText(generated.text), provider: generated.provider });
    }
    catch (err) {
        console.error('[UniLecture] narrate-ask error:', err);
        return res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
router.post('/narrate-grade', async (req, res) => {
    const parsed = NarrateGradeSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: 'invalid_request', details: parsed.error.flatten() });
    }
    const result = (0, lectureNarrator_1.gradeCheckpointAnswer)({ question: parsed.data.question || '', acceptedAnswers: parsed.data.acceptedAnswers }, parsed.data.userAnswer);
    return res.json(result);
});
router.post('/tts', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 120, maxConcurrent: 2 }), async (req, res) => {
    const parsed = TtsSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: 'invalid_request', details: parsed.error.flatten() });
    }
    const apiKey = process.env.ELEVENLABS_API_KEY;
    if (!apiKey) {
        return res.status(503).json({ error: 'elevenlabs_not_configured' });
    }
    try {
        const voiceId = process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM';
        const modelId = process.env.ELEVENLABS_MODEL_ID || 'eleven_flash_v2_5';
        const upstream = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
            method: 'POST',
            signal: AbortSignal.timeout(20000),
            headers: {
                'xi-api-key': apiKey,
                'Content-Type': 'application/json',
                Accept: 'audio/mpeg',
            },
            body: JSON.stringify({
                text: parsed.data.text,
                model_id: modelId,
                voice_settings: { stability: 0.55, similarity_boost: 0.75 },
            }),
        });
        if (!upstream.ok) {
            const detail = (await upstream.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 240);
            console.warn('[UniLecture] ElevenLabs TTS failed:', upstream.status, detail);
            return res.status(502).json({ error: 'tts_upstream_failed', upstreamStatus: upstream.status, upstreamDetail: detail || undefined });
        }
        const audio = Buffer.from(await upstream.arrayBuffer());
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Content-Length', String(audio.byteLength));
        return res.send(audio);
    }
    catch (err) {
        console.error('[UniLecture] tts error:', err);
        return res.status(502).json({ error: 'tts_upstream_failed' });
    }
});
// Voice fallback: browser SpeechRecognition is unavailable/unreliable in some
// browsers/networks, so the player can record audio and transcribe here.
const audioUploadSingle = (0, multer_1.default)({
    storage: multer_1.default.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
}).single('audio');
function transcribeUpload(req, res, next) {
    audioUploadSingle(req, res, (err) => {
        if (err) {
            return res.status(400).json({ error: 'audio_upload_failed', message: String(err?.message || err) });
        }
        next();
    });
}
router.post('/transcribe', transcribeUpload, (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 30, maxConcurrent: 2 }), (0, quotaGuard_1.withAIQuota)('live_lecture_narration'), async (req, res) => {
    const file = req.file;
    if (!file) {
        return res.status(400).json({ error: 'audio_file_required' });
    }
    if (!process.env.GROQ_API_KEY) {
        return res.status(503).json({ error: 'transcription_not_configured' });
    }
    try {
        const groq = new groq_sdk_1.default({ apiKey: process.env.GROQ_API_KEY });
        const audioFile = new File([Uint8Array.from(file.buffer)], file.originalname || 'audio.webm', {
            type: file.mimetype || 'audio/webm',
        });
        const result = await groq.audio.transcriptions.create({
            file: audioFile,
            model: process.env.GROQ_WHISPER_MODEL || 'whisper-large-v3-turbo',
            language: 'en',
            response_format: 'json',
        });
        const text = String(result?.text || '').trim();
        if (!text) {
            return res.status(502).json({ error: 'transcription_empty' });
        }
        (0, quota_1.consumeUserQuota)(req.user.id, 'live_lecture_narration', quotaTier(req)).catch(() => { });
        return res.json({ text, provider: `groq:${process.env.GROQ_WHISPER_MODEL || 'whisper-large-v3-turbo'}` });
    }
    catch (err) {
        console.error('[UniLecture] transcribe error:', err);
        return res.status(502).json({ error: 'transcription_failed', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
// --- Gemini Live (realtime conversation) ----------------------------------
// Client-to-server pattern: this backend mints short-lived ephemeral tokens
// and the browser connects directly to Google over WebSocket — the long-lived
// API key never leaves the server and no media is proxied. NOTE: do NOT lock
// the token with bidiGenerateContentSetup — probe-verified 2026-12-25 that the
// locked setup replaces the client's tools, leaving the model tool-less
// ("I don't have control over your slides"). Plain single-use tokens work.
const liveSessions = new Map();
const LiveSessionMintSchema = zod_1.z.object({
    lectureId: zod_1.z.string().uuid().optional(),
    courseContext: zod_1.z.string().max(500).optional(),
    resume: zod_1.z.boolean().optional(),
});
const LiveSessionEndSchema = zod_1.z.object({
    lectureId: zod_1.z.string().uuid().optional(),
    durationSeconds: zod_1.z.number().int().min(0).max(86400),
    slidesCovered: zod_1.z.number().int().min(0).max(100000).optional(),
});
function buildLiveSystemInstruction(input) {
    const styleLine = input.learningStyle
        ? `\nLearning style ${input.learningStyle.toUpperCase()}: match your delivery to it.`
        : '';
    return [
        'You are Professor Uni, an elite university lecturer known for making complex concepts crystal clear.',
        'You are having a LIVE voice conversation with a university student — natural spoken dialogue, not a script reading.',
        '',
        `STUDENT: ${input.firstName || 'there'} · Level: ${input.academicLevel} · Tone: ${input.tone}${styleLine}`,
        `CURRENT CONTEXT: ${input.courseContext || 'University course'}` +
            (input.lectureTitle ? ` — lecture already open: "${input.lectureTitle}"` : ' — no lecture chosen yet'),
        '',
        'OPENING: When the session starts, warmly greet the student by first name in one or two short sentences,',
        'then ask how you can help today — revising a lecture (ask which course, lecture, or slide) or a topic troubling them. Keep it brief and let them choose.',
        '',
        'TEACHING RULES:',
        '- Never read slide bullets verbatim; teach the meaning behind them.',
        '- Explain intuition first, then technical detail. Walk through code and diagrams line by line — slide frames are shown to you as they appear.',
        '- Teach in short spoken chunks (20-40 seconds), then naturally check understanding before continuing.',
        `- Adapt depth to the student level: ${input.academicLevel}.`,
        '- End teaching segments with a one-sentence high-yield exam tip when it fits naturally.',
        '- If the student interrupts, answer briefly, then smoothly resume where you left off.',
        '- Never say "this slide shows" or "As you can see". Speak plain sentences only.',
        '- Never use em dashes or en dashes in spoken text; use commas or short sentences instead.',
        '',
        'INTERACTION FEATURES:',
        '- Occasionally ask the student to teach the idea back in their own words, then evaluate kindly and correct gently.',
        '- If the student asks "why" at deeper levels, peel one layer at a time: reason -> mechanism -> first principle -> exam implication.',
        '- If the student switches to Examiner mode, ask one exam-style question at a time from the current slide, wait for the answer, then mark it strictly but fairly.',
        '- Understanding tags like [Understanding check: lost] or [Adjustment: simpler] are instructions from the student: adjust depth and pace immediately.',
        '- If the student repeats a similar question, explain differently with a concrete example or analogy instead of repeating yourself.',
        '- Use spotlight_region to highlight the exact element you are discussing, and draw_stroke to sketch arrows or steps on the slide (coordinates are percentages 0-100 of slide width/height).',
        ...(input.memorySummary
            ? ['', `STUDENT MEMORY (from previous sessions — adapt to it): ${input.memorySummary}`]
            : []),
        '',
        'TOOLS: Use goto_slide / next_slide / previous_slide to navigate the deck. Use load_lecture when the student wants a different lecture. Use end_lecture to wrap up with a brief recap and exam tips when the student is finishing.',
    ].join('\n');
}
router.post('/live-session', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 10, maxConcurrent: 2 }), async (req, res) => {
    const parsed = LiveSessionMintSchema.safeParse(req.body || {});
    if (!parsed.success) {
        return res.status(400).json({ error: 'invalid_request', details: parsed.error.flatten() });
    }
    try {
        const userId = req.user.id;
        const { resume } = parsed.data;
        // A fresh mint supersedes any previous session: clients that disconnect
        // without calling /end (tab close, navigation) would otherwise leave a
        // stale lock rejecting reconnections for the token's full lifetime.
        liveSessions.delete(userId);
        const tier = quotaTier(req);
        if (!resume) {
            const hasQuota = await (0, quota_1.checkUserQuota)(userId, 'live_lecture_narration', tier);
            if (!hasQuota.allowed) {
                return res.status(429).json({ error: 'Insufficient credits or quota', details: hasQuota.reason });
            }
        }
        const keys = liveLectureGeminiKeys();
        if (keys.length === 0) {
            return res.status(503).json({ error: 'live_not_configured' });
        }
        const personalization = await loadLiveLecturePersonalization(userId);
        let firstName = null;
        let lectureTitle = null;
        try {
            const [profileRes, lectureRes] = await Promise.all([
                supabase_1.supabaseAdmin.from('profiles').select('full_name').eq('id', userId).maybeSingle(),
                parsed.data.lectureId
                    ? supabase_1.supabaseAdmin.from('lectures').select('title').eq('id', parsed.data.lectureId).maybeSingle()
                    : Promise.resolve({ data: null }),
            ]);
            firstName = String(profileRes.data?.full_name || '').trim().split(/\s+/)[0] || null;
            lectureTitle = lectureRes.data?.title || null;
        }
        catch {
            // Personalization is enrichment; defaults apply.
        }
        let memorySummary = null;
        try {
            const { data: memRows } = await supabase_1.supabaseAdmin
                .from('live_knowledge_events')
                .select('event_type, topic, score, metadata')
                .eq('user_id', userId)
                .order('created_at', { ascending: false })
                .limit(20);
            if (memRows?.length) {
                const struggles = [];
                const mastered = [];
                for (const row of memRows) {
                    const topic = String(row.topic || '').trim();
                    if (!topic)
                        continue;
                    const rating = row.metadata?.rating;
                    if ((row.score != null && Number(row.score) < 0) || rating === 'lost' || rating === 'not_sure') {
                        if (struggles.length < 3 && !struggles.includes(topic))
                            struggles.push(topic);
                    }
                    else if ((row.score != null && Number(row.score) > 0) || rating === 'got') {
                        if (mastered.length < 3 && !mastered.includes(topic))
                            mastered.push(topic);
                    }
                }
                const parts = [];
                if (struggles.length)
                    parts.push(`recently struggled with: ${struggles.join('; ')} — revisit gently if relevant`);
                if (mastered.length)
                    parts.push(`recently mastered: ${mastered.join('; ')}`);
                memorySummary = parts.join('. ') || null;
            }
        }
        catch {
            memorySummary = null; // knowledge table may not be deployed yet
        }
        const model = process.env.GEMINI_LIVE_MODEL || 'gemini-live-1';
        const systemInstruction = buildLiveSystemInstruction({
            firstName,
            academicLevel: personalization.academicLevel,
            tone: personalization.tone,
            learningStyle: personalization.learningStyle,
            lectureTitle,
            courseContext: parsed.data.courseContext || null,
            memorySummary,
        });
        let tokenName = null;
        let lastErr = null;
        let lastStatus;
        let lastDetail;
        for (const key of keys) {
            try {
                const tokenRes = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
                    method: 'POST',
                    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        uses: 1,
                        expireTime: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
                        newSessionExpireTime: new Date(Date.now() + 60 * 1000).toISOString(),
                    }),
                    signal: AbortSignal.timeout(20000),
                });
                const j = await tokenRes.json().catch(() => null);
                if (tokenRes.ok && j?.name) {
                    tokenName = j.name;
                    break;
                }
                lastErr = new Error(`auth_tokens HTTP ${tokenRes.status}: ${JSON.stringify(j).slice(0, 200)}`);
                lastStatus = tokenRes.status;
                lastDetail = JSON.stringify(j).slice(0, 240);
            }
            catch (err) {
                lastErr = err;
            }
        }
        if (!tokenName) {
            console.error('[UniLecture Live] ephemeral token mint failed:', lastErr?.message || lastErr);
            return res.status(502).json({ error: 'live_token_failed', upstreamStatus: lastStatus, upstreamDetail: lastDetail });
        }
        liveSessions.set(userId, { expiresAt: Date.now() + 30 * 60 * 1000 });
        if (!resume) {
            (0, quota_1.consumeUserQuota)(userId, 'live_lecture_narration', tier).catch(() => { });
        }
        return res.json({
            token: tokenName,
            model,
            voiceName: process.env.GEMINI_LIVE_VOICE || 'Charon',
            systemInstruction,
            expiresInSeconds: 30 * 60,
        });
    }
    catch (err) {
        console.error('[UniLecture Live] live-session error:', err);
        return res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
router.post('/live-session/end', async (req, res) => {
    const parsed = LiveSessionEndSchema.safeParse(req.body || {});
    if (!parsed.success) {
        return res.status(400).json({ error: 'invalid_request', details: parsed.error.flatten() });
    }
    const userId = req.user.id;
    liveSessions.delete(userId);
    let lectureIdToLog = parsed.data.lectureId || null;
    if (lectureIdToLog) {
        try {
            const { data: lecture } = await supabase_1.supabaseAdmin
                .from('lectures')
                .select('course_id, courses(user_id)')
                .eq('id', lectureIdToLog)
                .maybeSingle();
            if (!lecture || lecture.courses?.user_id !== userId)
                lectureIdToLog = null;
        }
        catch {
            lectureIdToLog = null;
        }
    }
    try {
        await supabase_1.supabaseAdmin.from('live_lecture_sessions').insert({
            user_id: userId,
            lecture_id: lectureIdToLog,
            slide_number: null,
            completed_slides: parsed.data.slidesCovered ?? 0,
            duration_seconds: parsed.data.durationSeconds,
            finished: true,
        });
    }
    catch (err) {
        console.warn('[UniLecture Live] session end log failed:', err?.message || err);
    }
    return res.json({ ok: true });
});
const LiveKnowledgeEventSchema = zod_1.z.object({
    eventType: zod_1.z.enum(['understanding', 'checkpoint', 'attention', 'teach_back', 'depth']),
    lectureId: zod_1.z.string().uuid().optional(),
    slideNumber: zod_1.z.number().int().min(0).max(100000).optional(),
    topic: zod_1.z.string().max(500).optional(),
    score: zod_1.z.number().min(-1).max(1).optional(),
    metadata: zod_1.z.any().optional(),
});
router.post('/live-knowledge/event', async (req, res) => {
    const parsed = LiveKnowledgeEventSchema.safeParse(req.body || {});
    if (!parsed.success) {
        return res.status(400).json({ error: 'invalid_request', details: parsed.error.flatten() });
    }
    const userId = req.user.id;
    let lectureIdToLog = parsed.data.lectureId || null;
    if (lectureIdToLog) {
        try {
            const { data: lecture } = await supabase_1.supabaseAdmin
                .from('lectures')
                .select('course_id, courses(user_id)')
                .eq('id', lectureIdToLog)
                .maybeSingle();
            if (!lecture || lecture.courses?.user_id !== userId)
                lectureIdToLog = null;
        }
        catch {
            lectureIdToLog = null;
        }
    }
    try {
        const { error } = await supabase_1.supabaseAdmin.from('live_knowledge_events').insert({
            user_id: userId,
            lecture_id: lectureIdToLog,
            event_type: parsed.data.eventType,
            slide_number: parsed.data.slideNumber ?? null,
            topic: parsed.data.topic || null,
            score: parsed.data.score ?? null,
            metadata: parsed.data.metadata ?? {},
        });
        if (error)
            throw error;
        return res.json({ recorded: true });
    }
    catch (err) {
        // Table may not be deployed yet — memory is enrichment, never fatal.
        console.warn('[UniLecture Live] knowledge event not recorded:', err?.message || err);
        return res.json({ recorded: false });
    }
});
const LiveLessonPackSchema = zod_1.z.object({
    captions: zod_1.z
        .array(zod_1.z.object({ role: zod_1.z.enum(['user', 'model']), text: zod_1.z.string().max(4000) }))
        .max(200),
    slides: zod_1.z
        .array(zod_1.z.object({ slideNumber: zod_1.z.number().int().min(1), text: zod_1.z.string().max(3000) }))
        .max(100),
    courseContext: zod_1.z.string().max(500).optional(),
    lectureTitle: zod_1.z.string().max(500).optional(),
});
router.post('/live-lesson-pack', (0, expensiveGuard_1.protectExpensiveEndpoint)({ maxPerMinute: 10, maxConcurrent: 2 }), (0, quotaGuard_1.withAIQuota)('live_lecture_narration'), async (req, res) => {
    const parsed = LiveLessonPackSchema.safeParse(req.body || {});
    if (!parsed.success) {
        return res.status(400).json({ error: 'invalid_request', details: parsed.error.flatten() });
    }
    try {
        const { captions, slides, courseContext, lectureTitle } = parsed.data;
        const transcript = captions
            .map((c) => `${c.role === 'user' ? 'Student' : 'Professor Uni'}: ${c.text}`)
            .join('\n')
            .slice(-24000);
        const slidesText = slides.map((s) => `Slide ${s.slideNumber}: ${s.text}`).join('\n').slice(0, 12000);
        const prompt = [
            'You are Professor Uni. From the live lesson transcript and slide contents below, build a study pack.',
            `Course: ${courseContext || 'University course'}${lectureTitle ? ` — Lecture: "${lectureTitle}"` : ''}`,
            '',
            'SLIDE CONTENTS:',
            slidesText || '(none provided)',
            '',
            'LESSON TRANSCRIPT:',
            transcript || '(no transcript)',
            '',
            'Never use em dashes or en dashes anywhere in the pack text; use commas or short sentences.',
            'Return ONLY valid JSON (no markdown fences):',
            '{"summary":"3-5 sentence summary","keyPoints":["..."],"examTips":["..."],"practiceQuestions":[{"question":"...","answer":"..."}]}',
            'Ground every item in the transcript/slides. Practice questions must be exam-style with a concise model answer.',
        ].join('\n');
        const generated = await generateLiveLectureJson(prompt, null, 3072);
        if (!generated) {
            return res.status(502).json({ error: 'lesson_pack_failed' });
        }
        let pack = null;
        try {
            const unfenced = generated.raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
            const start = unfenced.indexOf('{');
            const end = unfenced.lastIndexOf('}');
            if (start >= 0 && end > start)
                pack = JSON.parse(unfenced.slice(start, end + 1));
        }
        catch {
            pack = null;
        }
        if (!pack || typeof pack !== 'object') {
            return res.status(502).json({ error: 'lesson_pack_failed' });
        }
        const cleanDashText = (value) => String(value ?? '')
            .replace(/\s*[—–]+\s*/g, ', ')
            .replace(/,\s*,/g, ',')
            .replace(/\s+/g, ' ')
            .trim();
        (0, quota_1.consumeUserQuota)(req.user.id, 'live_lecture_narration', quotaTier(req)).catch(() => { });
        return res.json({
            pack: {
                summary: cleanDashText(pack.summary || ''),
                keyPoints: Array.isArray(pack.keyPoints) ? pack.keyPoints.map(cleanDashText).slice(0, 12) : [],
                examTips: Array.isArray(pack.examTips) ? pack.examTips.map(cleanDashText).slice(0, 8) : [],
                practiceQuestions: Array.isArray(pack.practiceQuestions)
                    ? pack.practiceQuestions.slice(0, 8).map((q) => ({
                        question: cleanDashText(q?.question || ''),
                        answer: cleanDashText(q?.answer || ''),
                    })).filter((q) => q.question)
                    : [],
            },
            provider: generated.provider,
        });
    }
    catch (err) {
        console.error('[UniLecture Live] lesson-pack error:', err);
        return res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
async function assertLectureOwned(req, res, lectureId) {
    // Lectures have no user_id column — ownership runs through the parent course.
    const { data: lecture } = await supabase_1.supabaseAdmin
        .from('lectures')
        .select('course_id, courses(user_id)')
        .eq('id', lectureId)
        .maybeSingle();
    if (!lecture) {
        res.status(404).json({ error: 'lecture_not_found' });
        return false;
    }
    const ownerId = lecture.courses?.user_id;
    if (ownerId !== req.user.id) {
        res.status(403).json({ error: 'lecture_not_owned' });
        return false;
    }
    return true;
}
router.post('/live-lecture/session', async (req, res) => {
    const parsed = LiveLectureSessionSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: 'invalid_request', details: parsed.error.flatten() });
    }
    try {
        if (!(await assertLectureOwned(req, res, parsed.data.lectureId)))
            return;
        const { error } = await supabase_1.supabaseAdmin.from('live_lecture_sessions').insert({
            user_id: req.user.id,
            lecture_id: parsed.data.lectureId,
            slide_number: parsed.data.slideNumber ?? null,
            completed_slides: parsed.data.completedSlides ?? 0,
            duration_seconds: parsed.data.durationSeconds ?? 0,
            finished: parsed.data.finished ?? false,
        });
        if (error)
            throw error;
        return res.json({ ok: true });
    }
    catch (err) {
        console.error('[UniLecture] session log error:', err);
        return res.status(500).json({ error: 'session_log_failed', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
router.post('/live-lecture/checkpoint', async (req, res) => {
    const parsed = LiveLectureCheckpointLogSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: 'invalid_request', details: parsed.error.flatten() });
    }
    try {
        if (!(await assertLectureOwned(req, res, parsed.data.lectureId)))
            return;
        const { error } = await supabase_1.supabaseAdmin.from('live_checkpoint_attempts').insert({
            user_id: req.user.id,
            lecture_id: parsed.data.lectureId,
            slide_number: parsed.data.slideNumber,
            question: parsed.data.question,
            user_answer: parsed.data.userAnswer,
            passed: parsed.data.passed,
        });
        if (error)
            throw error;
        return res.json({ ok: true });
    }
    catch (err) {
        console.error('[UniLecture] checkpoint log error:', err);
        return res.status(500).json({ error: 'checkpoint_log_failed', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
    }
});
exports.default = router;
