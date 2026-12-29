import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { GoogleGenerativeAI } from '@google/generative-ai';
import Groq from 'groq-sdk';
import { requireAuth } from '@/lib/security/adminGuard';
import { enforceHighCostLimit } from '@/lib/ratelimit';
import { getGeminiApiKeys } from '@/lib/ai/geminiKeys';
import {
  GEMINI_CANDIDATE_MODELS,
  GROQ_SMART_MODELS,
} from '../../../../../../shared/constants/aiModels';
import {
  buildStudyPackPrompt,
  parseStudyPackPayload,
  type StudyPack,
} from '../../../../../../shared/lib/studyPack';
import { normalizeLatexMarkdown } from '../../../../../../shared/lib/latexNormalizer';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const StudyPackRequestSchema = z
  .object({
    sourceMode: z.enum(['notes', 'topic']),
    notesText: z.string().max(20000).optional(),
    topicTitle: z.string().max(400).optional(),
    courseHint: z.string().max(200).optional(),
  })
  .refine(
    (data) =>
      (data.sourceMode === 'notes' && (data.notesText?.trim().length ?? 0) >= 30) ||
      (data.sourceMode === 'topic' && (data.topicTitle?.trim().length ?? 0) >= 3),
    { message: 'Provide either scanned notes (at least 30 characters) or a lesson topic (at least 3 characters).' }
  );

async function generateStudyPack(prompt: string): Promise<StudyPack | null> {
  // 1. Gemini (low temperature 0.2 for grounded extraction)
  const geminiKeys = getGeminiApiKeys();
  for (const apiKey of geminiKeys) {
    const genAI = new GoogleGenerativeAI(apiKey);
    for (const modelName of GEMINI_CANDIDATE_MODELS) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
          },
        });
        const result = await model.generateContent(prompt);
        const parsed = parseStudyPackPayload(result.response.text());
        if (parsed) return parsed;
      } catch (err: any) {
        console.warn(`[StudyPack] Gemini ${modelName} fallback:`, err?.message?.slice(0, 120));
      }
    }
  }

  // 2. Groq fallback
  const groqKey = process.env.GROQ_API_KEY;
  if (groqKey) {
    const groq = new Groq({ apiKey: groqKey });
    for (const modelName of GROQ_SMART_MODELS) {
      try {
        const completion = await groq.chat.completions.create({
          model: modelName,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: prompt }],
        });
        const parsed = parseStudyPackPayload(completion.choices?.[0]?.message?.content || '');
        if (parsed) return parsed;
      } catch (err: any) {
        console.warn(`[StudyPack] Groq ${modelName} fallback:`, err?.message?.slice(0, 120));
      }
    }
  }

  return null;
}

export async function POST(req: NextRequest) {
  let releaseGuard: (() => void) | undefined;
  try {
    const { error, userId } = await requireAuth();
    if (error) return error;

    const limit = await enforceHighCostLimit(userId || 'anon');
    if (!limit.allowed) {
      return NextResponse.json(
        { error: 'Too many study pack requests. Please wait a moment and try again.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } }
      );
    }
    releaseGuard = limit.release;

    const body = await req.json().catch(() => null);
    const parsedReq = StudyPackRequestSchema.safeParse(body);
    if (!parsedReq.success) {
      return NextResponse.json(
        { error: parsedReq.error.issues[0]?.message || 'Invalid request payload.' },
        { status: 400 }
      );
    }

    const { deductUserCredits } = await import('@/lib/ai/quota');
    const creditCheck = await deductUserCredits(userId!, 'study-pack', 'gemini', 1);
    if (!creditCheck.allowed) {
      return NextResponse.json(
        {
          error:
            creditCheck.error ||
            'You have exhausted your AI Credits (0 remaining). Please top up in Billing to continue.',
          code: 'INSUFFICIENT_CREDITS',
          remainingCredits: creditCheck.remainingCredits,
        },
        { status: 402 }
      );
    }

    const prompt = buildStudyPackPrompt(parsedReq.data);
    const pack = await generateStudyPack(prompt);
    if (!pack) {
      return NextResponse.json(
        { error: 'Could not generate a Study Pack right now. Please try again.' },
        { status: 502 }
      );
    }

    return NextResponse.json({
      pack: {
        ...pack,
        revisionSummary: normalizeLatexMarkdown(pack.revisionSummary),
      },
      remainingCredits: creditCheck.remainingCredits,
    });
  } catch (err: any) {
    console.error('[StudyPack] Route error:', err);
    return NextResponse.json(
      { error: 'Failed to generate Study Pack.' },
      { status: 500 }
    );
  } finally {
    releaseGuard?.();
  }
}
