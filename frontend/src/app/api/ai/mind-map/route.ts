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
  buildMindMapPrompt,
  parseMindMapPayload,
  type LectureMindMap,
} from '../../../../../../shared/lib/mindMap';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MindMapRequestSchema = z.object({
  lectureTitle: z.string().max(240).optional(),
  courseName: z.string().max(240).optional(),
  slidesText: z.string().min(30, 'Slide text is required to build a Mind Map.').max(24000),
});

async function generateMindMap(prompt: string): Promise<LectureMindMap | null> {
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
        const parsed = parseMindMapPayload(result.response.text());
        if (parsed) return parsed;
      } catch (err: any) {
        console.warn(`[MindMap] Gemini ${modelName} fallback:`, err?.message?.slice(0, 120));
      }
    }
  }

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
        const parsed = parseMindMapPayload(completion.choices?.[0]?.message?.content || '');
        if (parsed) return parsed;
      } catch (err: any) {
        console.warn(`[MindMap] Groq ${modelName} fallback:`, err?.message?.slice(0, 120));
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
        { error: 'Too many mind map requests. Please wait a moment and try again.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } }
      );
    }
    releaseGuard = limit.release;

    const body = await req.json().catch(() => null);
    const parsedReq = MindMapRequestSchema.safeParse(body);
    if (!parsedReq.success) {
      return NextResponse.json(
        { error: parsedReq.error.issues[0]?.message || 'Invalid request payload.' },
        { status: 400 }
      );
    }

    const { deductUserCredits } = await import('@/lib/ai/quota');
    const creditCheck = await deductUserCredits(userId!, 'mind-map', 'gemini', 1);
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

    const prompt = buildMindMapPrompt(parsedReq.data);
    const mindMap = await generateMindMap(prompt);
    if (!mindMap) {
      return NextResponse.json(
        { error: 'Could not build a Mind Map for this lecture right now.' },
        { status: 502 }
      );
    }

    return NextResponse.json({
      mindMap,
      remainingCredits: creditCheck.remainingCredits,
    });
  } catch (err: any) {
    console.error('[MindMap] Route error:', err);
    return NextResponse.json({ error: 'Failed to generate Mind Map.' }, { status: 500 });
  } finally {
    releaseGuard?.();
  }
}
