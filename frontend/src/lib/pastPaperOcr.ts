import { v2 as cloudinary } from 'cloudinary';
import { GoogleGenerativeAI } from '@google/generative-ai';
import Groq from 'groq-sdk';
import { extractText as extractPdfText, getDocumentProxy } from 'unpdf';
import { compressPdfBuffer } from '@/lib/pdf/compressPdf';
import {
  GEMINI_CANDIDATE_MODELS,
  GROQ_VISION_MODELS,
  GROQ_SMART_MODELS,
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
- "total_questions" MUST be the total number of examination questions you can see in this ${isChunk ? 'page set' : 'document'}, counted even if you could not transcribe every one of them. Never set it lower than the number of items you return.

Return ONLY valid JSON (no markdown fences):
{
  "total_questions": 0,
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

/**
 * Reads the model-declared total question count. Used to decide whether an
 * extraction pass covered the whole document or was truncated.
 */
function parseDeclaredTotal(rawResponse: string): number | null {
  const m = String(rawResponse || '').match(/"total_questions"\s*:\s*(\d+)/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Reads the embedded text layer of a PDF (no OCR, no AI). Returns '' for
 * scanned papers that contain only images.
 */
async function extractPdfTextLayer(pdfBuffer: Buffer): Promise<string> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(pdfBuffer));
    const { text } = await extractPdfText(pdf, { mergePages: true });
    const merged = Array.isArray(text) ? text.join('\n') : text;
    return String(merged || '').replace(/\u0000/g, '').trim();
  } catch {
    return '';
  }
}

/**
 * Structures questions from the PDF text layer with a Groq text model.
 * This is the most accurate path for digitally-created papers: the model reads
 * exact characters instead of guessing from pixels.
 */
async function extractQuestionsFromTextLayer(
  text: string,
  courseCode: string,
  paperTitle: string
): Promise<{ questions: ExtractedQuestionItem[]; providerUsed: string | null; declaredTotal: number | null }> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return { questions: [], providerUsed: null, declaredTotal: null };

  const groq = new Groq({ apiKey });
  const prompt = buildQuestionExtractionPrompt(courseCode, paperTitle, false);
  const body = text.length > 120000 ? text.slice(0, 120000) : text;

  for (const model of GROQ_SMART_MODELS) {
    try {
      const completion = await withTimeout(
        groq.chat.completions.create({
          model,
          temperature: 0.1,
          max_tokens: 6000,
          messages: [
            { role: 'user', content: `${prompt}\n\nEXAM PAPER TEXT (verbatim):\n${body}` },
          ],
        }),
        25000,
        `groq-text:${model}`
      );
      const content = completion.choices?.[0]?.message?.content || '';
      const parsed = parseExtractedQuestionsPayload(content);
      if (parsed.length > 0) {
        return { questions: parsed, providerUsed: `groq-text:${model}`, declaredTotal: parseDeclaredTotal(content) };
      }
    } catch (err: any) {
      console.warn(`[PastPaperOCR] Groq text (${model}) notice:`, err?.message || err);
    }
  }

  return { questions: [], providerUsed: null, declaredTotal: null };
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

  // Probe pages in windows until one is unavailable (up to 20 pages). The old
  // two-window probe lost every page after page 12 on longer exam papers.
  const PAGE_WINDOW = 6;
  const MAX_PAGES = 20;
  let allPages: PageImagePart[] = [];

  for (let start = 1; start <= MAX_PAGES; start += PAGE_WINDOW) {
    const windowPages = Array.from({ length: PAGE_WINDOW }, (_, i) => start + i);
    const batch = await rasterizeCloudinaryPdfPages(effectiveImagePdfUrl, windowPages);
    allPages = [...allPages, ...batch];
    if (!batch.some((p) => p.pageNum === start + PAGE_WINDOW - 1)) break;
  }

  allPages.sort((a, b) => a.pageNum - b.pageNum);
  return { pageImages: allPages, upgradedCloudinaryUrl };
}

/**
 * All configured Gemini keys, primary first. A backup key (e.g. a second
 * project) is tried when the primary fails, so an expired key never disables
 * extraction entirely. Values are never logged.
 */
function getGeminiApiKeys(): string[] {
  const keys = [
    process.env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEY_BACKUP,
    process.env.GEMINI_API_KEY_2,
  ]
    .map((k) => (k || '').trim())
    .filter(Boolean);
  return Array.from(new Set(keys));
}

async function extractDirectPdfWithGemini(
  pdfBuffer: Buffer,
  courseCode: string,
  paperTitle: string
): Promise<{ questions: ExtractedQuestionItem[]; providerUsed: string | null; declaredTotal?: number | null }> {
  const apiKeys = getGeminiApiKeys();
  if (apiKeys.length === 0 || pdfBuffer.byteLength > 14 * 1024 * 1024) {
    return { questions: [], providerUsed: null };
  }

  const base64Pdf = pdfBuffer.toString('base64');
  const models = Array.from(new Set([...GEMINI_CANDIDATE_MODELS])).slice(0, 4);
  const directPrompt = buildQuestionExtractionPrompt(courseCode, paperTitle, false);

  // Fast 1-pass structured extraction first (handles typed + clean multi-page PDFs within 20s)
  for (let keyIndex = 0; keyIndex < apiKeys.length; keyIndex++) {
    const genAI = new GoogleGenerativeAI(apiKeys[keyIndex]);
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
        const rawText = res.response.text();
        const parsed = parseExtractedQuestionsPayload(rawText);
        if (parsed.length > 0) {
          return {
            questions: parsed,
            providerUsed: `gemini-pdf:${modelName}${keyIndex > 0 ? ':backup-key' : ''}`,
            declaredTotal: parseDeclaredTotal(rawText),
          };
        }
      } catch (err: any) {
        console.warn(`[PastPaperOCR] Gemini PDF direct (${modelName}, key ${keyIndex + 1}) notice:`, err?.message || err);
      }
    }
  }

  return { questions: [], providerUsed: null };
}

async function extractChunkWithGeminiVision(
  chunk: PageImagePart[],
  prompt: string
): Promise<{ questions: ExtractedQuestionItem[]; providerUsed: string | null; declaredTotal?: number | null }> {
  const apiKeys = getGeminiApiKeys();
  if (apiKeys.length === 0) return { questions: [], providerUsed: null };

  const models = Array.from(new Set([...GEMINI_CANDIDATE_MODELS])).slice(0, 3);
  const parts = chunk.map((img) => ({
    inlineData: { data: img.data, mimeType: img.mimeType as 'image/jpeg' },
  }));

  for (let keyIndex = 0; keyIndex < apiKeys.length; keyIndex++) {
    const genAI = new GoogleGenerativeAI(apiKeys[keyIndex]);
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
        const rawText = result.response.text();
        const parsed = parseExtractedQuestionsPayload(rawText);
        if (parsed.length > 0) {
          return {
            questions: parsed,
            providerUsed: `gemini-vision:${modelName}${keyIndex > 0 ? ':backup-key' : ''}`,
            declaredTotal: parseDeclaredTotal(rawText),
          };
        }
      } catch (err: any) {
        console.warn(`[PastPaperOCR] Gemini Vision (${modelName}, key ${keyIndex + 1}) notice:`, err?.message || err);
      }
    }
  }

  return { questions: [], providerUsed: null };
}

async function extractChunkWithGroqVision(
  chunk: PageImagePart[],
  prompt: string
): Promise<{ questions: ExtractedQuestionItem[]; providerUsed: string | null; declaredTotal?: number | null }> {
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
        return { questions: parsed, providerUsed: `groq-vision:${model}`, declaredTotal: parseDeclaredTotal(content) };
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
): Promise<{ questions: ExtractedQuestionItem[]; providerUsed: string | null; declaredTotal?: number | null }> {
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
        return { questions: parsed, providerUsed: `openrouter-vision:${model}`, declaredTotal: parseDeclaredTotal(content) };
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
): Promise<{ questions: ExtractedQuestionItem[]; providerUsed: string | null; declaredTotal?: number | null }> {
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
        return { questions: parsed, providerUsed: `openrouter-pdf:${model}`, declaredTotal: parseDeclaredTotal(content) };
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

  // Partial passes are merged at the end so nothing extracted early is lost.
  const partials: ExtractedQuestionItem[][] = [];

  // 0. Text-layer first (exact characters, no OCR guessing). Only runs when the
  // PDF actually has an embedded text layer; scanned papers fall through.
  if (pdfBuffer && !isImageUpload) {
    const textLayer = await extractPdfTextLayer(pdfBuffer);
    if (textLayer.replace(/\s+/g, ' ').length >= 400) {
      const textRes = await extractQuestionsFromTextLayer(textLayer, courseCode, paperTitle);
      if (textRes.questions.length > 0) {
        const declared = textRes.declaredTotal ?? null;
        if (declared === null || textRes.questions.length >= declared) {
          return {
            questions: textRes.questions,
            upgradedCloudinaryUrl: null,
            providerUsed: textRes.providerUsed,
          };
        }
        partials.push(textRes.questions);
      }
    }
  }

  // 1. Direct PDF extraction first when PDF buffer is available. Only accept
  // it as final when it covered everything the model itself declared; a
  // truncated pass is merged with the per-page pass below so the remaining
  // questions are never silently lost.
  if (pdfBuffer && !isImageUpload) {
    const directGemini = await extractDirectPdfWithGemini(pdfBuffer, courseCode, paperTitle);
    const declared = directGemini.declaredTotal ?? null;
    const looksComplete =
      directGemini.questions.length > 0 &&
      (declared === null || directGemini.questions.length >= declared);
    if (looksComplete) {
      return {
        questions: directGemini.questions,
        upgradedCloudinaryUrl: null,
        providerUsed: directGemini.providerUsed,
      };
    }
    if (directGemini.questions.length > 0) partials.push(directGemini.questions);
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

    const merged = mergeExtractedQuestionChunks([...partials, ...chunkResults]);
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
