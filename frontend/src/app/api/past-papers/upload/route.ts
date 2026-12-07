import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { v2 as cloudinary } from 'cloudinary';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { GEMINI_CANDIDATE_MODELS } from '../../../../../../shared/constants/aiModels';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // 60 seconds for PDF processing

cloudinary.config({
  cloud_name: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME || 'dtauhhlve',
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

async function uploadPdfBufferToCloudinary(buffer: Buffer, publicId: string): Promise<string | null> {
  if (!process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    return null;
  }
  return new Promise((resolve) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: 'unistudy_past_papers',
        resource_type: 'raw',
        public_id: publicId.replace(/[^a-zA-Z0-9_-]/g, '_'),
        format: 'pdf',
        overwrite: true,
      },
      (error, result) => {
        if (error) {
          console.warn('[uploadPdfBufferToCloudinary] Cloudinary error:', error.message);
          resolve(null);
        } else {
          resolve(result?.secure_url || null);
        }
      }
    );
    stream.end(buffer);
  });
}

/**
 * Two-step extraction pipeline:
 * Step 1 — Transcribe full PDF text verbatim (raw text, no JSON, keeps output budget free)
 * Step 2 — Extract all questions from the raw text with maxOutputTokens:16000 so no question is truncated
 */
async function extractQuestionsWithGemini(pdfBuffer: Buffer, courseCode: string): Promise<any[]> {
  if (!process.env.GEMINI_API_KEY) return [];

  const base64Data = pdfBuffer.toString('base64');
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

  // ── Step 1: Transcribe raw text ──────────────────────────────────────────
  let rawText = '';
  for (const modelName of GEMINI_CANDIDATE_MODELS) {
    try {
      const transcriber = genAI.getGenerativeModel({
        model: modelName,
        generationConfig: { maxOutputTokens: 8192, temperature: 0 },
      });
      const txResult = await transcriber.generateContent([
        { inlineData: { data: base64Data, mimeType: 'application/pdf' } },
        { text: 'Transcribe every word of this exam paper verbatim, page by page. Do not omit anything. Output raw text only.' },
      ]);
      rawText = txResult.response.text().trim();
      if (rawText.length > 200) break;
    } catch (err: any) {
      console.warn(`[upload/extract] Transcription model ${modelName} notice:`, err.message);
    }
  }

  if (!rawText) {
    console.warn('[upload/extract] Raw transcription failed — skipping extraction');
    return [];
  }

  // ── Step 2: Extract questions from raw text ──────────────────────────────
  const extractionPrompt = `You are an academic exam parser. The following is the full transcribed text of a university past examination paper for course ${courseCode}.
Extract EVERY SINGLE question verbatim — do not skip, truncate, or summarise anything.
If Part A has 50 MCQ questions numbered 1-50, you MUST include all 50 individually.
Include all parts (Part A, B, C, D or Section I, II, etc.).

Return ONLY a valid JSON array — no Markdown, no preamble:
[
  {
    "question_number": "1",
    "text_content": "Full question stem with all MCQ options (A. ... B. ... C. ... D. ...) verbatim",
    "extracted_topic": "MCQ|Topic or THEORY|Topic",
    "marks_available": 1
  }
]
Rules:
- Part A MCQ → question_number is "1", "2", … "50"; extracted_topic starts with "MCQ|".
- Part B short answer → "Part B - 1", "Part B - 2", …; extracted_topic starts with "THEORY|".
- Part C essay → "Part C - 1", …
- Part D case study → "Part D - 1", …
- Include all MCQ answer options (A/B/C/D) in text_content.
- DO NOT stop early. Output all questions.

Exam Paper Text:
${rawText}`;

  for (const modelName of GEMINI_CANDIDATE_MODELS) {
    try {
      const extractor = genAI.getGenerativeModel({
        model: modelName,
        generationConfig: { maxOutputTokens: 16000, temperature: 0.1 },
      });
      const exResult = await extractor.generateContent(extractionPrompt);
      const raw = exResult.response.text().trim();
      const clean = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
      const s = clean.indexOf('[');
      const e = clean.lastIndexOf(']');
      if (s !== -1 && e !== -1) {
        const parsed = JSON.parse(clean.slice(s, e + 1));
        if (Array.isArray(parsed) && parsed.length > 0) {
          console.log(`[upload/extract] Extracted ${parsed.length} questions via ${modelName}`);
          return parsed;
        }
      }
    } catch (err: any) {
      console.warn(`[upload/extract] Extraction model ${modelName} notice:`, err.message);
    }
  }

  return [];
}

function isAllowedUploadedPdfUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'res.cloudinary.com' ||
      host.endsWith('.cloudinary.com') ||
      host.endsWith('.supabase.co')
    );
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  let createdPaperId: string | null = null;
  const supabase = await createClient();

  try {
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const contentType = req.headers.get('content-type') || '';
    let incomingCourseCode = '';
    let incomingCourseName = '';
    let yearStr = '';
    let examType = 'end-semester';
    let incomingCourseId: string | null = null;
    let preUploadedFileUrl: string | null = null;
    let pdfBuffer: Buffer | null = null;

    if (contentType.includes('application/json')) {
      const jsonBody = await req.json().catch(() => null) as {
        fileUrl?: unknown;
        courseCode?: unknown;
        courseName?: unknown;
        year?: unknown;
        examType?: unknown;
        courseId?: unknown;
      } | null;

      if (!jsonBody || typeof jsonBody.fileUrl !== 'string' || !isAllowedUploadedPdfUrl(jsonBody.fileUrl)) {
        return NextResponse.json(
          { error: 'Valid uploaded PDF URL is required.' },
          { status: 400 }
        );
      }

      preUploadedFileUrl = jsonBody.fileUrl.trim();
      incomingCourseCode = String(jsonBody.courseCode || '').trim();
      incomingCourseName = String(jsonBody.courseName || '').trim();
      yearStr = String(jsonBody.year || '').trim();
      examType = String(jsonBody.examType || 'end-semester').trim();
      incomingCourseId = typeof jsonBody.courseId === 'string' ? jsonBody.courseId : null;
    } else {
      const formData = await req.formData();
      const file = formData.get('file') as File | null;
      incomingCourseCode = ((formData.get('courseCode') as string) || '').trim();
      incomingCourseName = ((formData.get('courseName') as string) || '').trim();
      yearStr = ((formData.get('year') as string) || '').trim();
      examType = ((formData.get('examType') as string) || 'end-semester').trim();
      incomingCourseId = formData.get('courseId') as string | null;

      if (!file) {
        return NextResponse.json({ error: 'No examination PDF file provided' }, { status: 400 });
      }

      const arrayBuffer = await file.arrayBuffer();
      pdfBuffer = Buffer.from(arrayBuffer);
    }

    let courseId = incomingCourseId && incomingCourseId !== 'new' ? incomingCourseId : null;
    let resolvedCourseCode = incomingCourseCode;
    let resolvedCourseName = incomingCourseName;

    // 1. Resolve or verify existing course
    if (courseId) {
      const { data: cData } = await supabase
        .from('courses')
        .select('id, course_code, title')
        .eq('id', courseId)
        .maybeSingle();

      if (cData) {
        resolvedCourseCode = resolvedCourseCode || cData.course_code || 'EXAM';
        resolvedCourseName = resolvedCourseName || cData.title;
      }
    }

    // 2. If no course ID, search user courses by code or create new course
    if (!courseId) {
      const normalizedCode = (resolvedCourseCode || 'GEN101').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const { data: existingCourse } = await supabase
        .from('courses')
        .select('id, course_code, title')
        .eq('user_id', user.id)
        .ilike('course_code', resolvedCourseCode || normalizedCode)
        .maybeSingle();

      if (existingCourse) {
        courseId = existingCourse.id;
        resolvedCourseCode = existingCourse.course_code;
        resolvedCourseName = resolvedCourseName || existingCourse.title;
      } else {
        const { data: newCourse, error: cErr } = await supabase
          .from('courses')
          .insert({
            course_code: resolvedCourseCode || normalizedCode,
            title: resolvedCourseName || resolvedCourseCode || normalizedCode,
            semester: 1,
            year: parseInt(yearStr, 10) || new Date().getFullYear(),
            user_id: user.id,
            colour: '#00004E',
          })
          .select('id, course_code, title')
          .single();

        if (cErr) throw cErr;
        courseId = newCourse.id;
        resolvedCourseCode = newCourse.course_code;
        resolvedCourseName = newCourse.title;
      }
    }

    // 3. Normalize Exam Details
    const normalizedExamType =
      examType === 'mid-semester' || examType === 'Midterm'
        ? 'mid-semester'
        : examType === 'resit'
        ? 'resit'
        : 'end-semester';

    const examTypeLabel =
      normalizedExamType === 'mid-semester' ? 'Midterm' : normalizedExamType === 'resit' ? 'Resit' : 'Final';

    const paperYear = parseInt(yearStr, 10) || new Date().getFullYear();
    const normalizedCode = (resolvedCourseCode || 'EXAM').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const paperTitle = `${resolvedCourseCode} - ${paperYear} ${examTypeLabel} Exam`;

    // 4. Deduplication Check
    const { data: existingPaper } = await supabase
      .from('past_papers')
      .select('id, title')
      .or(`course_id.eq.${courseId},normalized_course_code.eq.${normalizedCode}`)
      .eq('year', paperYear)
      .eq('exam_type', normalizedExamType)
      .maybeSingle();

    if (existingPaper) {
      return NextResponse.json(
        {
          error: `A past paper for ${resolvedCourseCode} (${paperYear} ${examTypeLabel} Exam) already exists in your course bank.`,
          paperId: existingPaper.id,
        },
        { status: 409 }
      );
    }

    // 5. Upload PDF file to Cloudinary (or use already-uploaded direct Cloudinary URL)
    const publicId = `paper_${user.id}_${normalizedCode}_${paperYear}_${normalizedExamType}_${Date.now()}`;
    const fileUrl =
      preUploadedFileUrl ||
      (pdfBuffer ? await uploadPdfBufferToCloudinary(pdfBuffer, publicId) : null);

    // If direct upload URL was supplied and we don't have pdfBuffer yet, fetch it server-side (up to 20 MB for Gemini extraction)
    if (!pdfBuffer && preUploadedFileUrl) {
      try {
        const pdfRes = await fetch(preUploadedFileUrl, {
          signal: AbortSignal.timeout(20000),
        });
        if (pdfRes.ok) {
          const contentLen = Number(pdfRes.headers.get('content-length') || '0');
          if (!contentLen || contentLen <= 20 * 1024 * 1024) {
            const arr = await pdfRes.arrayBuffer();
            if (arr.byteLength <= 20 * 1024 * 1024) {
              pdfBuffer = Buffer.from(arr);
            }
          }
        }
      } catch (fetchErr: any) {
        console.warn('[POST /api/past-papers/upload] Could not fetch uploaded PDF for inline OCR:', fetchErr?.message || fetchErr);
      }
    }

    // 6. Create DB record in past_papers
    const { data: paper, error: pErr } = await supabase
      .from('past_papers')
      .insert({
        user_id: user.id,
        course_id: courseId,
        title: paperTitle,
        year: paperYear,
        exam_type: normalizedExamType,
        status: 'ready',
        course_code: resolvedCourseCode,
        normalized_course_code: normalizedCode,
        shared_to_community: false,
      })
      .select()
      .single();

    if (pErr) throw pErr;
    createdPaperId = paper.id;

    // Save Cloudinary PDF URL in past_paper_pages table
    if (fileUrl) {
      await supabase.from('past_paper_pages').insert({
        past_paper_id: paper.id,
        paper_id: paper.id,
        page_number: 1,
        image_url: fileUrl,
      });
    }

    // 7. Extract Questions using Gemini Multimodal Vision / PDF Reading (cap inline PDF to 16MB)
    let extractedQuestions =
      pdfBuffer && pdfBuffer.byteLength <= 16 * 1024 * 1024
        ? await extractQuestionsWithGemini(pdfBuffer, resolvedCourseCode)
        : [];

    if (extractedQuestions.length === 0) {
      // Fallback default questions so student can immediately practice and drill with AI
      extractedQuestions = [
        {
          question_number: '1',
          text_content: `General Examination Questions (${paperTitle})\n\nThis paper was uploaded as a PDF document. You can practice with the AI Tutor on the core syllabus concepts for ${resolvedCourseCode}.`,
          extracted_topic: 'THEORY|General Course Concepts',
          marks_available: 20,
        },
      ];
    }

    // 8. Insert extracted questions into past_paper_questions
    const dbQuestions = extractedQuestions.map((q: any, i: number) => ({
      past_paper_id: paper.id,
      question_number: String(q.question_number || i + 1),
      text_content: String(q.text_content || 'Examination Question'),
      extracted_topic: String(q.extracted_topic || 'THEORY|Core Concepts'),
      marks_available: Number(q.marks_available || 10),
    }));

    const { error: qErr } = await supabase.from('past_paper_questions').insert(dbQuestions);
    if (qErr) {
      console.warn('[POST /api/past-papers/upload] Questions insert notice:', qErr.message);
    }

    return NextResponse.json({
      success: true,
      message: 'Past examination paper uploaded and indexed successfully!',
      paper,
    });
  } catch (err: any) {
    console.error('[POST /api/past-papers/upload] Error:', err);
    if (createdPaperId) {
      try {
        await supabase.from('past_papers').delete().eq('id', createdPaperId);
      } catch {
        // cleanup notice
      }
    }
    return NextResponse.json(
      { error: err.message || 'Failed to upload and process past paper' },
      { status: 500 }
    );
  }
}
