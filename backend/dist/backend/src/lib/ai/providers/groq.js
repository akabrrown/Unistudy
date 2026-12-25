"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getGroqClient = getGroqClient;
exports.handleGroqRequest = handleGroqRequest;
const groq_sdk_1 = __importDefault(require("groq-sdk"));
const aiModels_1 = require("../../../../../shared/constants/aiModels");
const flashcardExtractor_1 = require("../../../../../shared/lib/flashcardExtractor");
const mathSolver_1 = require("../../../../../shared/lib/mathSolver");
function getGroqClient() {
    if (!process.env.GROQ_API_KEY)
        throw new Error("GROQ_API_KEY is not set");
    return new groq_sdk_1.default({ apiKey: process.env.GROQ_API_KEY });
}
async function createCompletionWithModels(groq, models, buildPayload) {
    let lastError = null;
    for (const model of models) {
        try {
            return await groq.chat.completions.create(buildPayload(model));
        }
        catch (err) {
            lastError = err;
            console.warn(`[Groq] Model ${model} failed, trying next:`, err instanceof Error ? err.message : err);
        }
    }
    throw lastError || new Error('All Groq candidate models failed');
}
async function handleGroqRequest(req) {
    const groq = getGroqClient();
    const isFast = req.feature === 'daily_brief' ||
        req.feature === 'motivational_quote' ||
        req.feature === 'break_suggestion';
    const models = isFast ? aiModels_1.GROQ_FAST_MODELS : aiModels_1.GROQ_SMART_MODELS;
    if (req.feature === 'calculator') {
        const problemText = req.payload.prompt || '';
        const casCheck = (0, mathSolver_1.tryDeterministicMathSolve)(problemText);
        const prompt = (0, mathSolver_1.buildUniversalMathSolverPrompt)({
            problem: problemText,
            subject: req.payload.subject || 'Mathematics',
            level: req.payload.level || 'Undergraduate',
            verifiedComputation: casCheck,
        });
        return createCompletionWithModels(groq, aiModels_1.GROQ_SMART_MODELS, (model) => ({
            messages: [{ role: 'user', content: prompt }],
            model,
            temperature: 0.15,
            max_tokens: 3000,
            stream: true
        }));
    }
    if (req.feature === 'chat_message') {
        const cleanMessages = (req.payload.messages || []).map((m) => ({
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: String(m.content || '')
        }));
        return createCompletionWithModels(groq, models, (model) => ({
            messages: [
                { role: 'system', content: req.payload.systemPrompt || 'You are a helpful assistant.' },
                ...cleanMessages
            ],
            model,
            temperature: req.payload.temperature ?? 0.55,
            stream: req.payload.stream || false
        }));
    }
    if (req.feature === 'daily_brief') {
        const prompt = `Generate a daily study brief for the student.
      Weak Topics: ${(req.payload.weakTopics || []).join(', ')}
      Due Flashcards: ${req.payload.dueCards || 0}
      Exams: ${req.payload.upcomingExams || 'None'}
      
      Format: 3 specific tasks, time estimate, one motivational line.
      Constraint: Under 150 words. Strict.`;
        const result = await createCompletionWithModels(groq, models, (model) => ({
            messages: [{ role: 'user', content: prompt }],
            model
        }));
        return result.choices?.[0]?.message?.content || '';
    }
    if (req.feature === 'motivational_quote') {
        const result = await createCompletionWithModels(groq, models, (model) => ({
            messages: [{ role: 'user', content: `Give me a single motivational quote tailored for a ${req.payload.degree} student who has been performing ${req.payload.recentPerformance}. No intro.` }],
            model
        }));
        return result.choices?.[0]?.message?.content || 'Keep going!';
    }
    if (req.feature === 'flashcard_generation') {
        const prompt = (0, flashcardExtractor_1.buildGroundedFlashcardPrompt)(req.payload.slides && req.payload.slides.length > 0
            ? req.payload.slides
            : req.payload.prompt || '');
        const result = await createCompletionWithModels(groq, aiModels_1.GROQ_SMART_MODELS, (model) => ({
            messages: [{ role: 'user', content: prompt }],
            model,
            temperature: 0.2,
            response_format: { type: 'json_object' }
        }));
        return result.choices?.[0]?.message?.content || '{"flashcards": []}';
    }
    if (req.feature === 'quiz_generation') {
        const questionCount = req.payload.questionCount || 5;
        const difficulty = req.payload.difficulty || 'medium';
        const quizPrompt = `Generate exactly ${questionCount} questions at a ${difficulty} difficulty level grounded ONLY in the lecture content below.
Generate a MIX of question types: "mcq", "fill_in", and "theory".
Return ONLY a valid JSON object with a single root key "questions" containing an array of objects:
{
  "questions": [
    {
      "question": "string",
      "type": "mcq" | "fill_in" | "theory",
      "options": [{ "text": "string", "label": "A" }] | null,
      "correct_option": "string",
      "explanation": "string"
    }
  ]
}
For "mcq", include 4 options labeled A, B, C, D and set "correct_option" to the matching letter label.
For "fill_in", set "options" to null and "correct_option" to the exact expected word or phrase.
For "theory", set "options" to null and "correct_option" to a concise model answer.

Lecture content:
${req.payload.prompt || ''}`;
        const result = await createCompletionWithModels(groq, aiModels_1.GROQ_SMART_MODELS, (model) => ({
            messages: [
                { role: 'system', content: 'You are an expert university examiner. Output strictly valid JSON.' },
                { role: 'user', content: quizPrompt },
            ],
            model,
            temperature: 0.15,
            response_format: { type: 'json_object' },
        }));
        return result.choices?.[0]?.message?.content || '{"questions": []}';
    }
    // Fallback
    const result = await createCompletionWithModels(groq, models, (model) => ({
        messages: [{ role: 'user', content: req.payload.prompt || 'Hello' }],
        model
    }));
    return result.choices?.[0]?.message?.content;
}
