import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  extractQuestionsFromPaper,
  filterAuthenticQuestions,
} from '@/lib/pastPaperOcr';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // 60 seconds max duration for PDF / Vision OCR analysis

// Bank-only: this route never contacts the UPSA-Virtual archive directly. Papers are
// ingested into the local Supabase bank by the scheduled sync job.

function extractCourseCode(name: string): string {
  if (!name) return 'EXAM';
  const m = name.match(/([A-Z]{3,4}\s*\d{3})/i);
  return m ? m[1].toUpperCase().replace(/\s+/, ' ') : 'EXAM';
}

async function createServiceWriteClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  try {
    const { createClient: createServiceClient } = await import('@supabase/supabase-js');
    return createServiceClient(url, key);
  } catch {
    return null;
  }
}

export async function POST(
  req: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const params = await props.params;
    const paperId = params.id;
    const force = req.nextUrl.searchParams.get('force') === 'true';

    if (!paperId) {
      return NextResponse.json({ error: 'Missing past question paper ID' }, { status: 400 });
    }

    const supabase = await createClient();
    const isUuidInput =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paperId);

    // 1. Resolve legacy archive ids against the local bank only.
    let resolvedId = paperId;
    if (!isUuidInput) {
      const { data: bankRow } = await supabase
        .from('past_papers')
        .select('id')
        .eq('archive_file_id', paperId)
        .limit(1)
        .maybeSingle();
      if (!bankRow?.id) {
        return NextResponse.json(
          {
            error: 'not_in_bank',
            message:
              'This paper is not in your local bank yet, so it cannot be extracted. The daily sync will add it.',
          },
          { status: 404 }
        );
      }
      resolvedId = bankRow.id;
    }

    // 2. Load the bank paper and resolve its stored PDF/image source.
    let pdfBuffer: Buffer | null = null;
    let detectedMime = 'application/pdf';
    let targetPdfUrl = '';
    let paperTitle = 'Past Examination Paper';
    let courseCode = extractCourseCode(paperId);
    let resolvedPaperRecord: any = null;

    {
      const { data: pRec } = await supabase
        .from('past_papers')
        .select('*, courses(course_code, title)')
        .eq('id', resolvedId)
        .maybeSingle();

      if (!pRec) {
        return NextResponse.json(
          {
            error:
              'Past examination paper not found. This paper may have been updated or removed.',
          },
          { status: 404 }
        );
      }

      resolvedPaperRecord = pRec;
      paperTitle = pRec.title || paperTitle;
      courseCode =
        pRec.courses?.course_code || pRec.course_code || extractCourseCode(paperTitle);
      targetPdfUrl = pRec.file_url || pRec.pdf_url || '';

      if (!targetPdfUrl) {
        try {
          const { data: pageRows } = await supabase
            .from('past_paper_pages')
            .select('image_url')
            .eq('past_paper_id', pRec.id)
            .limit(1);
          if (pageRows && pageRows.length > 0 && pageRows[0].image_url) {
            targetPdfUrl = pageRows[0].image_url;
          }
        } catch {
          // Non-blocking lookup
        }
      }
    }

    // Central bank rows are shared across accounts, so their question rows can
    // only be written with the service role. User-owned papers use RLS.
    const writeClient = resolvedPaperRecord?.user_id
      ? supabase
      : (await createServiceWriteClient()) || supabase;

    // 3. Return cached authentic questions when present (never synthetic placeholders).
    if (!force) {
      const { data: existingQs } = await supabase
        .from('past_paper_questions')
        .select('*')
        .eq('past_paper_id', resolvedId)
        .order('question_number', { ascending: true });

      const authenticExisting = filterAuthenticQuestions(existingQs);
      const hadSyntheticRows =
        Array.isArray(existingQs) && existingQs.length > authenticExisting.length;

      if (hadSyntheticRows) {
        await writeClient
          .from('past_paper_questions')
          .delete()
          .eq('past_paper_id', resolvedId);
      }

      if (authenticExisting.length > 0 && !hadSyntheticRows) {
        return NextResponse.json({
          success: true,
          cached: true,
          questions: authenticExisting,
        });
      }
    } else {
      await writeClient
        .from('past_paper_questions')
        .delete()
        .eq('past_paper_id', resolvedId);
    }

    // 4. Fetch the stored PDF/image bytes for extraction.
    if (targetPdfUrl) {
      try {
        const pRes = await fetch(targetPdfUrl, { signal: AbortSignal.timeout(20000) });
        if (pRes.ok) {
          const contentTypeHeader = pRes.headers.get('content-type') || '';
          if (contentTypeHeader.startsWith('image/')) {
            detectedMime = contentTypeHeader.split(';')[0].trim();
          }
          const buf = await pRes.arrayBuffer();
          if (buf.byteLength > 100) {
            pdfBuffer = Buffer.from(buf);
          }
        }
      } catch {
        // Will attempt the internal proxy fallback below
      }
    }

    // 5. Fallback internal proxy call (still bank-only)
    if (!pdfBuffer && !targetPdfUrl) {
      try {
        const host = req.headers.get('host') || 'localhost:3000';
        const protocol = req.headers.get('x-forwarded-proto') || 'http';
        const internalUrl = `${protocol}://${host}/api/v1/past-questions/download?id=${encodeURIComponent(resolvedId)}`;
        const dlRes = await fetch(internalUrl, {
          headers: { cookie: req.headers.get('cookie') || '' },
          signal: AbortSignal.timeout(15000),
        });
        if (dlRes.ok) {
          const arrayBuf = await dlRes.arrayBuffer();
          if (arrayBuf.byteLength > 100) pdfBuffer = Buffer.from(arrayBuf);
        }
      } catch {
        // Ignore internal proxy notice
      }
    }

    // 6. Multi-Strategy Extraction (Gemini PDF -> Cloudinary Rasterization + Gemini/Groq/OpenRouter Vision -> OpenRouter PDF)
    const extraction = await extractQuestionsFromPaper({
      paperIdHint: resolvedId,
      paperTitle,
      courseCode,
      pdfBuffer,
      fileUrl: targetPdfUrl,
      mimeType: detectedMime,
    });

    // Persist upgraded image-type Cloudinary PDF URL so future opens/extractions rasterize instantly
    if (extraction.upgradedCloudinaryUrl && resolvedPaperRecord) {
      targetPdfUrl = extraction.upgradedCloudinaryUrl;
      try {
        await writeClient
          .from('past_papers')
          .update({ file_url: extraction.upgradedCloudinaryUrl })
          .eq('id', resolvedPaperRecord.id);
      } catch {
        // Non-blocking URL upgrade
      }
    }

    if (extraction.questions.length === 0) {
      return NextResponse.json({
        success: false,
        is_scanned: true,
        questions: [],
        pdf_url:
          targetPdfUrl || `/api/v1/past-questions/download?id=${encodeURIComponent(resolvedId)}`,
        message:
          'Automatic OCR could not extract individual questions from this document right now. Opening the PDF viewer so you can read and retry anytime.',
      });
    }

    // 7. Persist authentic extracted questions into Supabase
    if (resolvedPaperRecord) {
      try {
        // Deduplicate and disambiguate question numbers first: two sections can
        // legitimately both have "Question 1", and a unique constraint must not
        // silently drop one of them.
        const usedNumbers = new Map<string, number>();
        const seenRows = new Set<string>();
        const rowsToInsert = extraction.questions
          .map((q, idx) => {
            const base = String(q.question_number || idx + 1).trim();
            const occurrence = (usedNumbers.get(base) || 0) + 1;
            usedNumbers.set(base, occurrence);
            return {
              past_paper_id: resolvedPaperRecord.id,
              question_number: occurrence === 1 ? base : `${base}.${occurrence}`,
              text_content: String(q.text_content),
              extracted_topic: String(q.extracted_topic || 'THEORY|Examination Problem'),
              marks_available: Number(q.marks_available ?? (q.question_type === 'mcq' ? 1 : 20)),
            };
          })
          .filter((row) => {
            const key = `${row.question_number}::${row.text_content.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 80)}`;
            if (seenRows.has(key)) return false;
            seenRows.add(key);
            return true;
          });

        const { error: bulkErr } = await writeClient
          .from('past_paper_questions')
          .insert(rowsToInsert);

        if (bulkErr) {
          // Retry row by row so one bad row cannot drop the whole extraction.
          let saved = 0;
          for (const row of rowsToInsert) {
            const { error } = await writeClient.from('past_paper_questions').insert(row);
            if (!error) saved += 1;
          }
          console.warn(
            `[extract] bulk insert failed (${bulkErr.message}); saved ${saved}/${rowsToInsert.length} individually`
          );
        }
      } catch (insertErr: any) {
        console.warn('[extract] Supabase persistence notice:', insertErr.message);
      }
    }

    return NextResponse.json({
      success: true,
      cached: false,
      providerUsed: extraction.providerUsed,
      questions: extraction.questions.map((q, idx) => ({
        id: `extracted-${idx + 1}`,
        question_number: String(q.question_number || idx + 1),
        text_content: q.text_content,
        extracted_topic: q.extracted_topic,
        marks_available: q.marks_available,
        isMcq:
          q.question_type === 'mcq' ||
          /(?:^|\n)[ \t]*[A-Ea-e][.)][ \t]+\S/m.test(q.text_content || ''),
      })),
    });
  } catch (err: any) {
    console.error('[API /api/v1/past-questions/[id]/extract] Fatal error:', err);
    return NextResponse.json({ error: 'Failed to extract examination paper' }, { status: 500 });
  }
}
