import { v2 as cloudinary } from 'cloudinary';
import { GoogleGenerativeAI } from '@google/generative-ai';
import Groq from 'groq-sdk';
import { compressPdfBuffer } from '@/lib/pdf/compressPdf';
import {
  GEMINI_CANDIDATE_MODELS,
  GROQ_VISION_MODELS,
  OPENROUTER_VISION_MODELS,
} from '../../../shared/constants/aiModels';
import {
  ExtractedQuestionItem,
  buildCloudinaryPageImageUrls,
  filterAuthenticQuestions,
  isSyntheticPlaceholderQuestion,
  mergeExtractedQuestionChunks,
  parseExtractedQuestionsPayload,
} from '../../../shared/lib/pastPaperExtractor';

export { filterAuthenticQuestions, isSyntheticPlaceholderQuestion };

function ensureCloudinaryConfigured() {
  cloudinary.config({
    cloud_name:
      process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME ||
      process.env.CLOUDINARY_CLOUD_NAME ||
      'dtauhhlve',
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
}

const CLOUDINARY_IMAGE_PDF_MAX_BYTES = 9.8 * 1024 * 1024;

/**
 * Uploads a past paper buffer to Cloudinary. Uses resource_type:'image' for images and
 * PDFs under 9.8MB so pg_N JPEG page rasterization is enabled automatically; falls back
 * to resource_type:'raw' if larger or if Cloudinary image upload declines the payload.
 */
export async function uploadPaperBufferToCloudinary(
  buffer: Buffer,
  publicId: string,
  mimeType = 'application/pdf'
): Promise<string | null> {
  if (!process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    return null;
  }

  ensureCloudinaryConfigured();

  // Compress PDFs before storing (metadata strip + object streams).
  if (!mimeType.startsWith('image/')) {
    const compressed = await compressPdfBuffer(buffer);
    if (compressed.savedBytes > 0) {
      console.log(
        `[PastPaperOCR] compressed ${Math.round(compressed.originalSize / 1024)}KB -> ${Math.round(
          compressed.compressedSize / 1024
        )}KB`
      );
    }
    buffer = compressed.buffer;
  }

  const sanitizedId = publicId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const isImageFile = mimeType.startsWith('image/');
  const preferImageResource = isImageFile || buffer.byteLength <= CLOUDINARY_IMAGE_PDF_MAX_BYTES;

  const uploadAttempt = (resourceType: 'image' | 'raw'): Promise<string | null> =>
    new Promise((resolve) => {
      const options: Record<string, any> = {
        folder: 'unistudy_past_papers',
        resource_type: resourceType,
        public_id: sanitizedId,
        overwrite: true,
      };
      if (!isImageFile) {
        options.format = 'pdf';
      }

      const stream = cloudinary.uploader.upload_stream(options, (error, result) => {
        if (error) {
          console.warn(
            `[PastPaperOCR] Cloudinary ${resourceType} upload notice:`,
            error.message
          );
          resolve(null);
        } else {
          resolve(result?.secure_url || null);
        }
      });
      stream.end(buffer);
    });

  if (preferImageResource) {
    const imgUrl = await uploadAttempt('image');
    if (imgUrl) return imgUrl;
    if (isImageFile) return null;
  }

  return uploadAttempt('raw');
}

function buildQuestionExtractionPrompt(courseCode: string, paperTitle: string, isChunk = false): string {
  return `You are an expert university exam parser for ${courseCode || 'this course'} (${paperTitle}).
Carefully read EVERY word visible in the attached exam paper ${isChunk ? 'pages' : 'document'} (printed text, photographed sheets, tables, diagrams, and sub-questions).
Transcribe and extract EVERY authentic examination question verbatim in sequential order.

Rules:
- Keep main questions (e.g., Question 1, Question 2) grouped with their scenario/preamble and all sub-questions (a), (b), (i), (ii) cleanly inside "text_content" using markdown lists.
- If a section has MCQs, extract EACH numbered MCQ individually with ALL answer options (A, B, C, D) verbatim in "text_content", and set "question_type": "mcq".
- For structured, case study, database design, calculation, or essay questions, set "question_type": "theory".
- If there is a table, transcribe it as a markdown table inside "text_content". If there is a figure/diagram, describe it briefly in brackets e.g. [Diagram: ER entities...].
- NEVER invent questions or output generic study placeholders. If a page only contains an instruction cover sheet and zero questions, return {"questions": []}.

Return ONLY valid JSON (no markdown fences):
{
  "questions": [
    {
      "question_number": "1",
      "question_type": "theory",
      "text_content": "Full verbatim question text...",
      "extracted_topic": "THEORY|Entity-Relationship Modelling",
      "marks_available": 20
    }
  ]
}`;
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

interface PageImagePart {
  pageNum: number;
  data: string;
  mimeType: string;
}

async function rasterizeCloudinaryPdfPages(
  cloudinaryImagePdfUrl: string,
  pageNumbers: number[]
): Promise<PageImagePart[]> {
  const results = await Promise.all(
    pageNumbers.map(async (pg) => {
      const candidateUrls = buildCloudinaryPageImageUrls(cloudinaryImagePdfUrl, pg);
      for (const pageUrl of candidateUrls) {
        try {
          const res = await fetch(pageUrl, { signal: AbortSignal.timeout(12000) });
          if (res.ok) {
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.byteLength > 2000) {
              return { pageNum: pg, data: buf.toString('base64'), mimeType: 'image/jpeg' };
            }
          }
        } catch {
          // Try alternate transformation URL
        }
      }
      return null;
    })
  );

  return results.filter((r): r is PageImagePart => Boolean(r));
}

async function collectPaperPageImages(options: {
  paperIdHint: string;
  fileUrl?: string | null;
  pdfBuffer?: Buffer | null;
  mimeType?: string | null;
}): Promise<{ pageImages: PageImagePart[]; upgradedCloudinaryUrl: string | null }> {
  const { paperIdHint, fileUrl, pdfBuffer, mimeType } = options;

  // Direct image upload (e.g. photo taken of exam page)
  if (mimeType && mimeType.startsWith('image/') && pdfBuffer && pdfBuffer.byteLength > 500) {
    return {
      pageImages: [
        { pageNum: 1, data: pdfBuffer.toString('base64'), mimeType },
      ],
      upgradedCloudinaryUrl: null,
    };
  }

  let effectiveImagePdfUrl: string | null =
    fileUrl && fileUrl.includes('res.cloudinary.com') && !fileUrl.includes('/raw/upload/')
      ? fileUrl
      : null;
  let upgradedCloudinaryUrl: string | null = null;

  // Upgrade /raw/upload/ or missing Cloudinary URLs to resource_type:'image' when <= 9.8MB
  if (!effectiveImagePdfUrl && pdfBuffer && pdfBuffer.byteLength <= CLOUDINARY_IMAGE_PDF_MAX_BYTES) {
    const uploaded = await uploadPaperBufferToCloudinary(
      pdfBuffer,
      `ocr_${paperIdHint}_${Date.now()}`,
      'application/pdf'
    );
    if (uploaded && !uploaded.includes('/raw/upload/')) {
      effectiveImagePdfUrl = uploaded;
      upgradedCloudinaryUrl = uploaded;
    }
  }

  if (!effectiveImagePdfUrl) {
    return { pageImages: [], upgradedCloudinaryUrl: null };
  }

  const batch1 = await rasterizeCloudinaryPdfPages(effectiveImagePdfUrl, [1, 2, 3, 4, 5, 6]);
  let allPages = [...batch1];

  // If page 6 exists, probe pages 7..12 as well (supports 7+ page scanned exam papers)
  if (batch1.some((p) => p.pageNum === 6)) {
    const batch2 = await rasterizeCloudinaryPdfPages(effectiveImagePdfUrl, [7, 8, 9, 10, 11, 12]);
    allPages = [...allPages, ...batch2];
  }

  allPages.sort((a, b) => a.pageNum - b.pageNum);
  return { pageImages: allPages, upgradedCloudinaryUrl };
}

async function extractDirectPdfWithGemini(
  pdfBuffer: Buffer,
  courseCode: string,
  paperTitle: string
): Promise<{ questions: ExtractedQuestionItem[]; providerUsed: string | null }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || pdfBuffer.byteLength > 14 * 1024 * 1024) {
    return { questions: [], providerUsed: null };
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const base64Pdf = pdfBuffer.toString('base64');
  const models = Array.from(new Set([...GEMINI_CANDIDATE_MODELS])).slice(0, 4);
  const directPrompt = buildQuestionExtractionPrompt(courseCode, paperTitle, false);

  // Fast 1-pass structured extraction first (handles typed + clean multi-page PDFs within 20s)
  for (const modelName of models) {
    try {
      const model = genAI.getGenerativeModel({
        model: modelName,
        generationConfig: {
          maxOutputTokens: 16384,
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      });
      const res = await withTimeout(
        model.generateContent([
          { inlineData: { data: base64Pdf, mimeType: 'application/pdf' } },
          { text: directPrompt },
        ]),
        22000,
        `gemini-pdf:${modelName}`
      );
      const parsed = parseExtractedQuestionsPayload(res.response.text());
      if (parsed.length > 0) {
        return { questions: parsed, providerUsed: `gemini-pdf:${modelName}` };
      }
    } catch (err: any) {
      console.warn(`[PastPaperOCR] Gemini PDF direct (${modelName}) notice:`, err?.message || err);
    }
  }

  return { questions: [], providerUsed: null };
}

async function extractChunkWithGeminiVision(
  chunk: PageImagePart[],
  prompt: string
): Promise<{ questions: ExtractedQuestionItem[]; providerUsed: string | null }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return { questions: [], providerUsed: null };

  const genAI = new GoogleGenerativeAI(apiKey);
  const models = Array.from(new Set([...GEMINI_CANDIDATE_MODELS])).slice(0, 3);
  const parts = chunk.map((img) => ({
    inlineData: { data: img.data, mimeType: img.mimeType as 'image/jpeg' },
  }));

  for (const modelName of models) {
    try {
      const model = genAI.getGenerativeModel({
        model: modelName,
        generationConfig: {
          maxOutputTokens: 8192,
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      });
      const result = await withTimeout(
        model.generateContent([prompt, ...parts]),
        20000,
        `gemini-vision:${modelName}`
      );
      const parsed = parseExtractedQuestionsPayload(result.response.text());
      if (parsed.length > 0) {
        return { questions: parsed, providerUsed: `gemini-vision:${modelName}` };
      }
    } catch (err: any) {
      console.warn(`[PastPaperOCR] Gemini Vision (${modelName}) notice:`, err?.message || err);
    }
  }

  return { questions: [], providerUsed: null };
}

async function extractChunkWithGroqVision(
  chunk: PageImagePart[],
  prompt: string
): Promise<{ questions: ExtractedQuestionItem[]; providerUsed: string | null }> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return { questions: [], providerUsed: null };

  const groq = new Groq({ apiKey });
  const imageContent = chunk.map((img) => ({
    type: 'image_url' as const,
    image_url: { url: `data:${img.mimeType};base64,${img.data}` },
  }));

  for (const model of GROQ_VISION_MODELS) {
    try {
      const completion = await withTimeout(
        groq.chat.completions.create({
          model,
          temperature: 0.1,
          max_tokens: 4096,
          messages: [
            {
              role: 'user',
              content: [{ type: 'text', text: prompt }, ...imageContent] as any,
            },
          ],
        }),
        18000,
        `groq-vision:${model}`
      );
      const content = completion.choices?.[0]?.message?.content || '';
      const parsed = parseExtractedQuestionsPayload(content);
      if (parsed.length > 0) {
        return { questions: parsed, providerUsed: `groq-vision:${model}` };
      }
    } catch (err: any) {
      console.warn(`[PastPaperOCR] Groq Vision (${model}) notice:`, err?.message || err);
    }
  }

  return { questions: [], providerUsed: null };
}

async function extractChunkWithOpenRouterVision(
  chunk: PageImagePart[],
  prompt: string
): Promise<{ questions: ExtractedQuestionItem[]; providerUsed: string | null }> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return { questions: [], providerUsed: null };

  const imageContent = chunk.map((img) => ({
    type: 'image_url',
    image_url: { url: `data:${img.mimeType};base64,${img.data}` },
  }));

  for (const model of OPENROUTER_VISION_MODELS) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        signal: AbortSignal.timeout(22000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://unistudy.app',
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 4096,
          messages: [
            {
              role: 'user',
              content: [{ type: 'text', text: prompt }, ...imageContent],
            },
          ],
        }),
      });

      if (!res.ok) continue;
      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content || '';
      const parsed = parseExtractedQuestionsPayload(content);
      if (parsed.length > 0) {
        return { questions: parsed, providerUsed: `openrouter-vision:${model}` };
      }
    } catch (err: any) {
      console.warn(`[PastPaperOCR] OpenRouter Vision (${model}) notice:`, err?.message || err);
    }
  }

  return { questions: [], providerUsed: null };
}

async function extractDirectPdfWithOpenRouter(
  pdfBuffer: Buffer,
  courseCode: string,
  paperTitle: string
): Promise<{ questions: ExtractedQuestionItem[]; providerUsed: string | null }> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey || pdfBuffer.byteLength > 12 * 1024 * 1024) {
    return { questions: [], providerUsed: null };
  }

  const prompt = buildQuestionExtractionPrompt(courseCode, paperTitle, false);
  const dataUri = `data:application/pdf;base64,${pdfBuffer.toString('base64')}`;

  for (const model of OPENROUTER_VISION_MODELS.slice(0, 3)) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        signal: AbortSignal.timeout(25000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://unistudy.app',
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 6000,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'file', file: { filename: 'exam.pdf', file_data: dataUri } },
              ],
            },
          ],
        }),
      });

      if (!res.ok) continue;
      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content || '';
      const parsed = parseExtractedQuestionsPayload(content);
      if (parsed.length > 0) {
        return { questions: parsed, providerUsed: `openrouter-pdf:${model}` };
      }
    } catch (err: any) {
      console.warn(`[PastPaperOCR] OpenRouter PDF (${model}) notice:`, err?.message || err);
    }
  }

  return { questions: [], providerUsed: null };
}

export interface PaperExtractionResult {
  questions: ExtractedQuestionItem[];
  upgradedCloudinaryUrl: string | null;
  providerUsed: string | null;
}

/**
 * Multi-strategy past paper OCR & question extraction pipeline:
 * 1. Direct PDF via Gemini (fast single-pass structured JSON)
 * 2. Cloudinary PDF -> JPEG page rasterization (supports raw/upload upgrades & 7+ pages)
 * 3. Parallel chunked Image Vision across Gemini -> Groq Vision -> OpenRouter Vision
 * 4. OpenRouter native PDF file fallback
 * Never fabricates synthetic placeholder questions on failure.
 */
export async function extractQuestionsFromPaper(options: {
  paperIdHint: string;
  paperTitle: string;
  courseCode: string;
  pdfBuffer?: Buffer | null;
  fileUrl?: string | null;
  mimeType?: string | null;
}): Promise<PaperExtractionResult> {
  const { paperIdHint, paperTitle, courseCode, pdfBuffer, fileUrl, mimeType } = options;
  const isImageUpload = Boolean(mimeType && mimeType.startsWith('image/'));

  // 1. Direct PDF extraction first when PDF buffer is available
  if (pdfBuffer && !isImageUpload) {
    const directGemini = await extractDirectPdfWithGemini(pdfBuffer, courseCode, paperTitle);
    if (directGemini.questions.length > 0) {
      return {
        questions: directGemini.questions,
        upgradedCloudinaryUrl: null,
        providerUsed: directGemini.providerUsed,
      };
    }
  }

  // 2. Rasterize pages into JPEGs (critical for camera-photo / scanned PDFs!)
  const { pageImages, upgradedCloudinaryUrl } = await collectPaperPageImages({
    paperIdHint,
    fileUrl,
    pdfBuffer,
    mimeType,
  });

  if (pageImages.length > 0) {
    const chunkPrompt = buildQuestionExtractionPrompt(courseCode, paperTitle, pageImages.length > 2);
    const chunks: PageImagePart[][] = [];
    for (let i = 0; i < pageImages.length; i += 2) {
      chunks.push(pageImages.slice(i, i + 2));
    }

    let chosenProvider: string | null = null;
    const chunkResults = await Promise.all(
      chunks.map(async (chunk) => {
        const gRes = await extractChunkWithGeminiVision(chunk, chunkPrompt);
        if (gRes.questions.length > 0) {
          chosenProvider = chosenProvider || gRes.providerUsed;
          return gRes.questions;
        }

        const qRes = await extractChunkWithGroqVision(chunk, chunkPrompt);
        if (qRes.questions.length > 0) {
          chosenProvider = chosenProvider || qRes.providerUsed;
          return qRes.questions;
        }

        const orRes = await extractChunkWithOpenRouterVision(chunk, chunkPrompt);
        if (orRes.questions.length > 0) {
          chosenProvider = chosenProvider || orRes.providerUsed;
          return orRes.questions;
        }

        return [];
      })
    );

    const merged = mergeExtractedQuestionChunks(chunkResults);
    if (merged.length > 0) {
      return {
        questions: merged,
        upgradedCloudinaryUrl,
        providerUsed: chosenProvider,
      };
    }
  }

  // 3. Final fallback: OpenRouter native PDF ingestion (handles >10MB PDFs or blocked rasterization)
  if (pdfBuffer && !isImageUpload) {
    const orPdf = await extractDirectPdfWithOpenRouter(pdfBuffer, courseCode, paperTitle);
    if (orPdf.questions.length > 0) {
      return {
        questions: orPdf.questions,
        upgradedCloudinaryUrl,
        providerUsed: orPdf.providerUsed,
      };
    }
  }

  return {
    questions: [],
    upgradedCloudinaryUrl,
    providerUsed: null,
  };
}
