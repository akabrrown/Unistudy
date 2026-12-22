import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  extractQuestionsFromPaper,
  uploadPaperBufferToCloudinary,
} from '@/lib/pastPaperOcr';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // 60 seconds for PDF / Vision OCR processing

function isAllowedUploadedFileUrl(rawUrl: string): boolean {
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
    let fileMimeType = 'application/pdf';
    let fileBuffer: Buffer | null = null;

    if (contentType.includes('application/json')) {
      const jsonBody = (await req.json().catch(() => null)) as {
        fileUrl?: unknown;
        mimeType?: unknown;
        courseCode?: unknown;
        courseName?: unknown;
        year?: unknown;
        examType?: unknown;
        courseId?: unknown;
      } | null;

      if (
        !jsonBody ||
        typeof jsonBody.fileUrl !== 'string' ||
        !isAllowedUploadedFileUrl(jsonBody.fileUrl)
      ) {
        return NextResponse.json(
          { error: 'Valid uploaded exam file URL is required.' },
          { status: 400 }
        );
      }

      preUploadedFileUrl = jsonBody.fileUrl.trim();
      if (typeof jsonBody.mimeType === 'string' && jsonBody.mimeType.trim()) {
        fileMimeType = jsonBody.mimeType.trim();
      }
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
        return NextResponse.json({ error: 'No examination PDF or image file provided' }, { status: 400 });
      }

      fileMimeType = file.type || 'application/pdf';
      const arrayBuffer = await file.arrayBuffer();
      fileBuffer = Buffer.from(arrayBuffer);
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
      normalizedExamType === 'mid-semester'
        ? 'Midterm'
        : normalizedExamType === 'resit'
        ? 'Resit'
        : 'Final';

    const paperYear = parseInt(yearStr, 10) || new Date().getFullYear();
    const normalizedCode = (resolvedCourseCode || 'EXAM').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const paperTitle = `${resolvedCourseCode} - ${paperYear} ${examTypeLabel} Exam`;

    // 4. Upload to Cloudinary (preferring image resource type under 9.8MB for pg_N rasterization)
    const publicId = `paper_${user.id}_${normalizedCode}_${paperYear}_${normalizedExamType}_${Date.now()}`;
    let fileUrl =
      preUploadedFileUrl ||
      (fileBuffer ? await uploadPaperBufferToCloudinary(fileBuffer, publicId, fileMimeType) : null);

    // Fetch direct cloud file server-side if URL was pre-uploaded directly from browser
    if (!fileBuffer && fileUrl) {
      try {
        const pdfRes = await fetch(fileUrl, {
          signal: AbortSignal.timeout(20000),
        });
        if (pdfRes.ok) {
          const contentLen = Number(pdfRes.headers.get('content-length') || '0');
          if (!contentLen || contentLen <= 20 * 1024 * 1024) {
            const arr = await pdfRes.arrayBuffer();
            if (arr.byteLength <= 20 * 1024 * 1024) {
              fileBuffer = Buffer.from(arr);
            }
          }
        }
      } catch (fetchErr: any) {
        console.warn('[POST /api/past-papers/upload] Cloud file fetch notice:', fetchErr?.message || fetchErr);
      }
    }

    // 5. Deduplication Check — scoped strictly to this student's own bank.
    // Central-bank papers auto-ingested for other students share the same
    // course code/year/exam type, so they must never block a personal upload.
    const { data: existingPaper } = await supabase
      .from('past_papers')
      .select('id, title')
      .eq('user_id', user.id)
      .or(`course_id.eq.${courseId},normalized_course_code.eq.${normalizedCode}`)
      .eq('year', paperYear)
      .eq('exam_type', normalizedExamType)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    let paper: any;
    const isReupload = Boolean(existingPaper?.id);

    const basePaperPayload = {
      course_id: courseId,
      title: paperTitle,
      year: paperYear,
      exam_type: normalizedExamType,
      status: 'ready',
      course_code: resolvedCourseCode,
      normalized_course_code: normalizedCode,
      ...(fileUrl ? { file_url: fileUrl } : {}),
    };

    const isMissingFileUrlColumn = (err: any) => {
      const msg = String(err?.message || err || '').toLowerCase();
      return msg.includes('file_url') && (msg.includes('column') || msg.includes('schema cache') || msg.includes('does not exist'));
    };

    if (existingPaper) {
      // Re-uploading the same paper (e.g. after correcting a bad PDF) refreshes
      // the existing record instead of dead-ending on a 409 the user cannot
      // resolve from the dashboard.
      let refreshedPaper: any = null;
      let refreshErr: any = null;
      ({ data: refreshedPaper, error: refreshErr } = await supabase
        .from('past_papers')
        .update(basePaperPayload)
        .eq('id', existingPaper.id)
        .eq('user_id', user.id)
        .select()
        .single());

      if (refreshErr && fileUrl && isMissingFileUrlColumn(refreshErr)) {
        const { file_url: _ignore, ...withoutFileUrl } = basePaperPayload as any;
        ({ data: refreshedPaper, error: refreshErr } = await supabase
          .from('past_papers')
          .update(withoutFileUrl)
          .eq('id', existingPaper.id)
          .eq('user_id', user.id)
          .select()
          .single());
      }

      if (refreshErr) throw refreshErr;
      paper = refreshedPaper;

      // Old page renders never match the newly uploaded file.
      await supabase.from('past_paper_pages').delete().eq('past_paper_id', existingPaper.id);
    } else {
      // 6. Create DB record in past_papers
      const insertPayload: any = {
        user_id: user.id,
        ...basePaperPayload,
        shared_to_community: false,
      };
      let createdPaper: any = null;
      let pErr: any = null;
      ({ data: createdPaper, error: pErr } = await supabase
        .from('past_papers')
        .insert(insertPayload)
        .select()
        .single());

      if (pErr && fileUrl && isMissingFileUrlColumn(pErr)) {
        const { file_url: _ignore, ...withoutFileUrl } = insertPayload;
        ({ data: createdPaper, error: pErr } = await supabase
          .from('past_papers')
          .insert(withoutFileUrl)
          .select()
          .single());
      }

      if (pErr) throw pErr;
      paper = createdPaper;
      createdPaperId = paper.id;
    }

    // 7. Run Multi-Strategy PDF + Rasterized Vision OCR Extraction.
    // An OCR failure must never discard a paper that was already stored
    // successfully — the viewer can retry extraction later.
    let extraction: Awaited<ReturnType<typeof extractQuestionsFromPaper>> = {
      questions: [],
      upgradedCloudinaryUrl: null,
      providerUsed: null,
    };
    try {
      extraction = await extractQuestionsFromPaper({
        paperIdHint: paper.id,
        paperTitle,
        courseCode: resolvedCourseCode,
        pdfBuffer: fileBuffer,
        fileUrl,
        mimeType: fileMimeType,
      });
    } catch (extractionErr: any) {
      console.warn(
        '[POST /api/past-papers/upload] Extraction notice:',
        extractionErr?.message || extractionErr
      );
    }

    if (extraction.upgradedCloudinaryUrl) {
      fileUrl = extraction.upgradedCloudinaryUrl;
      try {
        await supabase
          .from('past_papers')
          .update({ file_url: extraction.upgradedCloudinaryUrl })
          .eq('id', paper.id);
      } catch {
        // Non-blocking URL upgrade
      }
    }

    // Save Cloudinary file URL in past_paper_pages table
    if (fileUrl) {
      await supabase.from('past_paper_pages').insert({
        past_paper_id: paper.id,
        page_number: 1,
        image_url: fileUrl,
      });
    }

    // 8. Persist strictly authentic extracted questions (never fabricate placeholder questions!)
    if (extraction.questions.length > 0) {
      // Replace the previous extraction when this was a re-upload; keep the
      // existing questions untouched if a fresh extraction produced nothing.
      if (isReupload) {
        await supabase.from('past_paper_questions').delete().eq('past_paper_id', paper.id);
      }

      const dbQuestions = extraction.questions.map((q, i) => ({
        past_paper_id: paper.id,
        question_number: String(q.question_number || i + 1),
        text_content: String(q.text_content),
        extracted_topic: String(q.extracted_topic || 'THEORY|Core Concepts'),
        marks_available: Number(q.marks_available ?? 20),
      }));

      const { error: qErr } = await supabase.from('past_paper_questions').insert(dbQuestions);
      if (qErr) {
        console.warn('[POST /api/past-papers/upload] Questions insert notice:', qErr.message);
      }
    }

    return NextResponse.json({
      success: true,
      extractedCount: extraction.questions.length,
      needsExtraction: extraction.questions.length === 0,
      providerUsed: extraction.providerUsed,
      replaced: isReupload,
      message:
        extraction.questions.length > 0
          ? `Extracted ${extraction.questions.length} authentic questions from your past paper.`
          : 'Past paper PDF uploaded. Opening the viewer will run automatic Vision OCR extraction.',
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
