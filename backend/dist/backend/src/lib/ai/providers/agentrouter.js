"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleAgentRouterRequest = handleAgentRouterRequest;
const aiModels_1 = require("../../../../../shared/constants/aiModels");
async function handleAgentRouterRequest(req) {
    const apiKey = process.env.AGENTROUTER_API_KEY;
    if (!apiKey) {
        throw new Error('AGENTROUTER_API_KEY is not set');
    }
    const rawBaseUrl = process.env.AGENTROUTER_BASE_URL || 'https://api.agentrouter.to/v1';
    const baseUrl = rawBaseUrl.replace(/\/+$/, '');
    const userContent = req.feature === 'quiz_generation'
        ? `Generate exactly ${req.payload.questionCount || 5} questions at a ${req.payload.difficulty || 'medium'} difficulty level grounded ONLY in the lecture content below.
Return ONLY valid JSON: { "questions": [{ "question": string, "type": "mcq" | "fill_in" | "theory", "options": [{ "text": string, "label": string }] | null, "correct_option": string, "explanation": string }] }.\n\nLecture content:\n${req.payload.prompt || ''}`
        : (req.payload.prompt || 'Hello');
    const messages = req.payload.messages
        ? [
            { role: 'system', content: req.payload.systemPrompt || 'You are UniStudy academic assistant.' },
            ...req.payload.messages.map((m) => ({
                role: m.role === 'assistant' ? 'assistant' : 'user',
                content: String(m.content || ''),
            })),
        ]
        : [
            ...(req.payload.systemPrompt ? [{ role: 'system', content: req.payload.systemPrompt }] : []),
            { role: 'user', content: userContent },
        ];
    const temperature = req.feature === 'flashcard_generation'
        ? 0.2
        : (req.payload.temperature ?? 0.55);
    const candidateModels = req.model_tier === 'smart'
        ? ['claude-3-5-sonnet', 'deepseek-r1', 'gpt-4o', ...aiModels_1.AGENTROUTER_CANDIDATE_MODELS]
        : ['gpt-4o-mini', 'meta-llama/llama-3.3-70b-instruct', ...aiModels_1.AGENTROUTER_CANDIDATE_MODELS];
    const uniqueModels = Array.from(new Set(candidateModels));
    let lastError = 'All AgentRouter candidate models failed';
    for (const model of uniqueModels) {
        try {
            const endpoint = baseUrl.endsWith('/v1')
                ? `${baseUrl}/chat/completions`
                : `${baseUrl}/v1/chat/completions`;
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    model,
                    messages,
                    temperature,
                }),
            });
            const result = await response.json();
            if (!response.ok) {
                lastError = result?.error?.message || result?.msg || `AgentRouter HTTP ${response.status}`;
                continue;
            }
            const content = result.choices?.[0]?.message?.content;
            if (content) {
                return content;
            }
        }
        catch (err) {
            lastError = err?.message || String(err);
        }
    }
    throw new Error(`[AgentRouter] ${lastError}`);
}
