"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleOpenRouterRequest = handleOpenRouterRequest;
const aiModels_1 = require("../../../../../shared/constants/aiModels");
async function handleOpenRouterRequest(req) {
    if (!process.env.OPENROUTER_API_KEY)
        throw new Error("OPENROUTER_API_KEY is not set");
    const userContent = req.feature === 'quiz_generation'
        ? `Generate exactly ${req.payload.questionCount || 5} questions at a ${req.payload.difficulty || 'medium'} difficulty level grounded ONLY in the lecture content below.
Return ONLY valid JSON: { "questions": [{ "question": string, "type": "mcq" | "fill_in" | "theory", "options": [{ "text": string, "label": string }] | null, "correct_option": string, "explanation": string }] }.\n\nLecture content:\n${req.payload.prompt || ''}`
        : (req.payload.prompt || 'Hello');
    const messages = req.payload.messages
        ? [
            { role: "system", content: req.payload.systemPrompt || "You are a helpful assistant." },
            ...req.payload.messages.map((m) => ({
                role: m.role === 'assistant' ? 'assistant' : 'user',
                content: String(m.content || '')
            }))
        ]
        : [
            { role: "user", content: userContent }
        ];
    let lastError = 'All OpenRouter candidate models failed';
    for (const model of aiModels_1.OPENROUTER_CANDIDATE_MODELS) {
        try {
            const temperature = req.feature === 'flashcard_generation'
                ? 0.2
                : (req.payload.temperature ?? 0.55);
            const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${process.env.OPENROUTER_API_KEY}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ model, messages, temperature })
            });
            const result = await response.json();
            if (!response.ok) {
                lastError = result?.error?.message || `OpenRouter HTTP ${response.status}`;
                continue;
            }
            const content = result.choices?.[0]?.message?.content;
            if (content)
                return content;
        }
        catch (err) {
            lastError = err instanceof Error ? err.message : String(err);
        }
    }
    throw new Error(lastError);
}
