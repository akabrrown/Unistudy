"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getGeminiModel = getGeminiModel;
exports.callGeminiWithFallback = callGeminiWithFallback;
exports.handleGeminiRequest = handleGeminiRequest;
const generative_ai_1 = require("@google/generative-ai");
const aiModels_1 = require("../../../../../shared/constants/aiModels");
const flashcardExtractor_1 = require("../../../../../shared/lib/flashcardExtractor");
const GEMINI_MODELS = [...aiModels_1.GEMINI_CANDIDATE_MODELS];
async function getGeminiModel() {
    const key = process.env.GEMINI_API_KEY;
    if (!key)
        throw new Error('GEMINI_API_KEY is not set');
    const genAI = new generative_ai_1.GoogleGenerativeAI(key);
    // Return the first model name; the router will handle fallback via callWithFallback
    return genAI.getGenerativeModel({ model: GEMINI_MODELS[0] });
}
async function callGeminiWithFallback(buildRequest) {
    const key = process.env.GEMINI_API_KEY;
    if (!key)
        throw new Error('GEMINI_API_KEY is not set');
    const genAI = new generative_ai_1.GoogleGenerativeAI(key);
    try {
        let lastErr;
        for (const modelName of GEMINI_MODELS) {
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
                    continue;
                }
                throw err;
            }
        }
        throw lastErr;
    }
    catch (err) {
        console.error('[Gemini] All models exhausted, propagating to router fallback:', err?.message || err);
        throw err;
    }
}
async function handleGeminiRequest(req) {
    return callGeminiWithFallback(async (model) => {
        let accessibilityContext = '';
        if (req.userSettings) {
            const s = req.userSettings;
            accessibilityContext = `
        Tutor Identity: Your name is ${s.ai_tutor_name}. You have a ${s.ai_personality} personality.
        Language: You MUST respond entirely in the language code: ${s.language}.
        Tone: ${s.ai_tone}
        Reading Level: ${s.ai_reading_level} (adapt the complexity of your vocabulary and concepts to this level).
        Learning Style: ${s.learning_style ? `Target a ${s.learning_style} learning style.` : ''}
      `;
        }
        if (req.feature === 'slide_explanation') {
            const prompt = `
        You are an expert university tutor. Explain this slide to a student.
        Student Context: ${JSON.stringify(req.payload.studentContext || {})}
        ${accessibilityContext}
        
        DETECT content type (calculation vs conceptual).
        CALCULATION MODE: WHY then HOW, every step shown, anti-essay guard.
        CONCEPTUAL MODE: analogy first, then academic definition, then example.
      `;
            const result = await model.generateContent([
                prompt,
                {
                    inlineData: {
                        data: req.payload.imageBase64.replace(/^data:image\/\w+;base64,/, ""),
                        mimeType: "image/jpeg"
                    }
                }
            ]);
            const explanation = result.response.text();
            return explanation;
        }
        if (req.feature === 'quiz_generation') {
            const questionCount = req.payload.questionCount || 5;
            const difficulty = req.payload.difficulty || 'medium';
            const systemInstruction = `Generate exactly ${questionCount} questions at a ${difficulty} difficulty level.
You must generate a MIX of question types: "mcq" (Multiple Choice), "fill_in" (Fill in the blank), and "theory" (Essay/Short Answer).
Return ONLY a JSON array of objects with the structure:
{ 
  "question": string, 
  "type": "mcq" | "fill_in" | "theory",
  "options": [{ "text": string, "label": string }] | null (for mcq only, otherwise null. Use labels "A", "B", "C", etc.), 
  "correct_option": string (for mcq, use label like "A", "B", etc. For fill_in, provide the exact word/phrase. For theory, provide a model ideal answer),
  "explanation": string (brief explanation of the answer)
}`;
            const parts = [];
            // Text-based path: use slide text content from the backend
            if (req.payload.prompt) {
                parts.push({ text: `${systemInstruction}\n\nLecture content:\n${req.payload.prompt}` });
            }
            // Image-based fallback path (if images are explicitly provided)
            else if (req.payload.imageBase64Array && req.payload.imageBase64Array.length > 0) {
                parts.push({ text: `${systemInstruction}\n\nGenerate questions from the provided slide images.` });
                for (const img of req.payload.imageBase64Array) {
                    parts.push({
                        inlineData: {
                            data: img.replace(/^data:image\/\w+;base64,/, ""),
                            mimeType: "image/jpeg"
                        }
                    });
                }
            }
            else {
                throw new Error('No slide content or images provided for quiz generation.');
            }
            const result = await model.generateContent({
                contents: [{ role: 'user', parts }],
                generationConfig: { responseMimeType: "application/json", temperature: 0.15 }
            });
            return JSON.parse(result.response.text());
        }
        if (req.feature === 'flashcard_generation') {
            const prompt = (0, flashcardExtractor_1.buildGroundedFlashcardPrompt)(req.payload.slides && req.payload.slides.length > 0
                ? req.payload.slides
                : req.payload.prompt || '');
            const result = await model.generateContent({
                contents: [{ role: 'user', parts: [{ text: prompt }] }],
                generationConfig: { responseMimeType: "application/json", temperature: 0.2 }
            });
            return JSON.parse(result.response.text());
        }
        if (req.feature === 'study_poster') {
            const prompt = `
        You are an expert educator. Generate a structured one-page study infographic from the provided lecture text.
        The output MUST be a JSON object matching this structure:
        {
          "title": "Main Topic",
          "sections": [
            {
              "heading": "Section Heading",
              "points": ["Fact 1", "Fact 2"]
            }
          ],
          "keywords": ["keyword1", "keyword2"]
        }
        
        Lecture text:
        ${req.payload.prompt}
      `;
            const result = await model.generateContent({
                contents: [{ role: 'user', parts: [{ text: prompt }] }],
                generationConfig: { responseMimeType: "application/json" }
            });
            return JSON.parse(result.response.text());
        }
        if (req.feature === 'cheat_sheet') {
            const prompt = `
        You are an expert educator. Compress the entire following lecture into a maximum-density one-page study cheat sheet.
        Include all formulas, key definitions, and essential facts. Remove all padding.
        The output MUST be a JSON object matching this structure:
        {
          "title": "Cheat Sheet Title",
          "columns": [
            {
              "category": "Category Name",
              "items": ["Dense fact or formula 1", "Dense fact 2"]
            }
          ]
        }
        
        Lecture text:
        ${req.payload.prompt}
      `;
            const result = await model.generateContent({
                contents: [{ role: 'user', parts: [{ text: prompt }] }],
                generationConfig: { responseMimeType: "application/json" }
            });
            return JSON.parse(result.response.text());
        }
        if (req.feature === 'generate_mnemonics') {
            const prompt = `
        Generate exactly 3 types of mnemonics to help memorize the following list of facts or steps:
        1. Acronym (using the first letters)
        2. Sentence mnemonic (a memorable sentence using the first letters)
        3. Rhyme (a short rhyme connecting the concepts)
        
        The output MUST be a JSON object matching this structure:
        {
          "acronym": "The acronym",
          "sentence": "The sentence",
          "rhyme": "The rhyme"
        }
        
        Facts/Steps:
        ${req.payload.prompt}
      `;
            const result = await model.generateContent({
                contents: [{ role: 'user', parts: [{ text: prompt }] }],
                generationConfig: { responseMimeType: "application/json" }
            });
            return JSON.parse(result.response.text());
        }
        // Fallback for other Gemini text tasks
        const result = await model.generateContent(req.payload.prompt || 'Hello');
        return result.response.text();
    });
}
