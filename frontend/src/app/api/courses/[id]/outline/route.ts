import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';
import Groq from 'groq-sdk';
import { extractText as extractPdfText, getDocumentProxy } from 'unpdf';
import { createClient } from '@/lib/supabase/server';
import { getGeminiApiKeys } from '@/lib/ai/geminiKeys';
import {
  GEMINI_CANDIDATE_MODELS,
  GROQ_SMART_MODELS,
} from '../../../../../../../shared/constants/aiModels';
import {
  CourseOutlineSchema,
  buildCourseOutlineExtractionPrompt,
  parseCourseOutlinePayload,
  type CourseOutline,
} from '../../../../../../../shared/lib/courseOutline';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_PDF_BYTES = 15 * 1024 * 1024; // 15 MB

async function extractTextFromPdfBuffer(buffer: Buffer): Promise<string> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const { text } = await extractPdfText(pdf, { mergePages: true });
    return typeof text === 'string' ? text.trim() : '';
  } catch (err) {
    console.warn('[CourseOutline] unpdf extraction notice:', err);
    return '';
  }
}

async function runOutlineExtractionLLM(
  rawText: string,
  pdfBuffer: Buffer | null,
  courseTitleHint: string
): Promise<CourseOutline | null> {
  const prompt = buildCourseOutlineExtractionPrompt(rawText, courseTitleHint);

  // 1. Gemini (supports both text and inline PDF multimodal fallback if scanned)
  const geminiKeys = getGeminiApiKeys();
  for (const apiKey of geminiKeys) {
    const genAI = new GoogleGenerativeAI(apiKey);
    for (const modelName of GEMINI_CANDIDATE_MODELS) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          generationConfig: {
            temperature: 0.15,
            responseMimeType: 'application/json',
          },
        });

        const parts: any[] = [{ text: prompt }];
        if (pdfBuffer && rawText.length < 300) {
          parts.push({
            inlineData: {
              mimeType: 'application/pdf',
              data: pdfBuffer.toString('base64'),
            },
          });
        }

        const result = await model.generateContent(parts);
        const text = result.response.text();
        const parsed = parseCourseOutlinePayload(text);
        if (parsed) return parsed;
      } catch (err: any) {
        console.warn(`[CourseOutline] Gemini ${modelName} fallback:`, err?.message?.slice(0, 140));
      }
    }
  }

  // 2. Groq fallback (when text was extracted cleanly)
  const groqKey = process.env.GROQ_API_KEY;
  if (groqKey && rawText.length >= 80) {
    const groq = new Groq({ apiKey: groqKey });
    for (const modelName of GROQ_SMART_MODELS) {
      try {
        const completion = await groq.chat.completions.create({
          model: modelName,
          temperature: 0.15,
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: prompt }],
        });
        const content = completion.choices?.[0]?.message?.content || '';
        const parsed = parseCourseOutlinePayload(content);
        if (parsed) return parsed;
      } catch (err: any) {
        console.warn(`[CourseOutline] Groq ${modelName} fallback:`, err?.message?.slice(0, 140));
      }
    }
  }

  return null;
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: courseId } = await context.params;
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Verify course ownership server-side (IDOR protection)
  const { data: course } = await supabase
    .from('courses')
    .select('id')
    .eq('id', courseId)
    .eq('user_id', user.id)
    .maybeSingle();

  if (!course) {
    return NextResponse.json({ error: 'Course not found' }, { status: 404 });
  }

  const { data, error } = await supabase
    .from('course_outlines')
    .select('id, source_filename, outline_data, week_count, resource_count, updated_at')
    .eq('course_id', courseId)
    .eq('user_id', user.id)
    .maybeSingle();

  if (error) {
    // Table may not be migrated yet in local dev
    if (error.code === '42P01' || error.message?.includes('course_outlines')) {
      return NextResponse.json({ outline: null, deployed: false });
    }
    return NextResponse.json({ error: 'Failed to load course outline' }, { status: 500 });
  }

  if (!data) {
    return NextResponse.json({ outline: null, deployed: true });
  }

  const validated = CourseOutlineSchema.safeParse(data.outline_data);
  return NextResponse.json({
    deployed: true,
    id: data.id,
    sourceFilename: data.source_filename,
    updatedAt: data.updated_at,
    outline: validated.success ? validated.data : data.outline_data,
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: courseId } = await context.params;
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Verify course ownership server-side (IDOR protection)
  const { data: course } = await supabase
    .from('courses')
    .select('id, title, course_code')
    .eq('id', courseId)
    .eq('user_id', user.id)
    .maybeSingle();

  if (!course) {
    return NextResponse.json({ error: 'Course not found' }, { status: 404 });
  }

  const contentType = req.headers.get('content-type') || '';
  let rawText = '';
  let pdfBuffer: Buffer | null = null;
  let sourceFilename = 'Course Outline';

  if (contentType.includes('multipart/form-data')) {
    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Please attach a Course Outline PDF file.' }, { status: 400 });
    }
    if (file.size === 0 || file.size > MAX_PDF_BYTES) {
      return NextResponse.json(
        { error: 'File must be a non-empty PDF under 15 MB.' },
        { status: 400 }
      );
    }
    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith('.pdf') && file.type !== 'application/pdf') {
      return NextResponse.json(
        { error: 'Only PDF course outlines are supported for file upload.' },
        { status: 400 }
      );
    }
    sourceFilename = file.name.slice(0, 180);
    pdfBuffer = Buffer.from(await file.arrayBuffer());
    rawText = await extractTextFromPdfBuffer(pdfBuffer);
  } else {
    const body = (await req.json().catch(() => null)) as {
      text?: unknown;
      filename?: unknown;
    } | null;
    rawText = typeof body?.text === 'string' ? body.text.trim() : '';
    sourceFilename =
      typeof body?.filename === 'string' && body.filename.trim()
        ? body.filename.trim().slice(0, 180)
        : 'Pasted Course Outline';
    if (rawText.length < 40) {
      return NextResponse.json(
        { error: 'Please paste at least 40 characters of syllabus text.' },
        { status: 400 }
      );
    }
  }

  const courseHint = [course.course_code, course.title].filter(Boolean).join(' — ');
  const outline = await runOutlineExtractionLLM(rawText, pdfBuffer, courseHint);

  if (!outline) {
    return NextResponse.json(
      { error: 'Could not extract a structured weekly outline from this document. Please check that the PDF is readable and try again.' },
      { status: 422 }
    );
  }

  const resourceCount = outline.weeks.reduce((sum, w) => sum + w.resources.length, 0);

  const { data: saved, error: saveError } = await supabase
    .from('course_outlines')
    .upsert(
      {
        course_id: courseId,
        user_id: user.id,
        source_filename: sourceFilename,
        outline_data: outline,
        week_count: outline.weeks.length,
        resource_count: resourceCount,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'course_id,user_id' }
    )
    .select('id, source_filename, updated_at')
    .single();

  if (saveError) {
    console.error('[CourseOutline] DB upsert error:', saveError);
    return NextResponse.json(
      {
        error:
          saveError.code === '42P01'
            ? 'The course_outlines table is not yet migrated in Supabase. Apply migration 20261229_course_outlines.sql first.'
            : 'Failed to save parsed course outline.',
      },
      { status: 500 }
    );
  }

  return NextResponse.json({
    id: saved.id,
    sourceFilename: saved.source_filename,
    updatedAt: saved.updated_at,
    outline,
  });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: courseId } = await context.params;
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { error } = await supabase
    .from('course_outlines')
    .delete()
    .eq('course_id', courseId)
    .eq('user_id', user.id);

  if (error) {
    return NextResponse.json({ error: 'Failed to remove course outline' }, { status: 500 });
  }

  return NextResponse.json({ deleted: true });
}
