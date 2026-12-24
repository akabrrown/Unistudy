import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  normalizePastPaperTitle,
  isUidString,
  extractCourseCode,
  resolveDisplayCourseCode,
} from '@/lib/past-papers/titleNormalizer';
import { filterAuthenticQuestions } from '@/lib/pastPaperOcr';

export const dynamic = 'force-dynamic';

function parseYear(val: any): number {
  if (typeof val === 'number') return val;
  if (!val) return new Date().getFullYear();
  const m = String(val).match(/(\d{4})/);
  return m ? parseInt(m[1], 10) : new Date().getFullYear();
}

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const params = await props.params;
    const paperId = params.id;

    if (!paperId) {
      return NextResponse.json({ error: 'Missing past question id' }, { status: 400 });
    }

    const supabase = await createClient();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paperId);

    // 1. If valid UUID, look up in Supabase past_papers database
    if (isUuid) {
      try {
        const { data: paper, error: dbError } = await supabase
          .from('past_papers')
          .select(`
            *,
            courses(id, course_code, title, colour),
            past_paper_questions(id, question_number, text_content, extracted_topic, marks_available)
          `)
          .eq('id', paperId)
          .maybeSingle();

        if (paper) {
          let courseData = Array.isArray(paper.courses) ? paper.courses[0] : paper.courses;
          // If courseData is missing due to RLS, look it up with service role if paper has course_id
          if (!courseData && paper.course_id) {
            const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
            const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
            if (serviceKey && supaUrl) {
              try {
                const { createClient: createServiceClient } = await import('@supabase/supabase-js');
                const adminSupa = createServiceClient(supaUrl, serviceKey);
                const { data: cRecord } = await adminSupa
                  .from('courses')
                  .select('id, course_code, title, colour')
                  .eq('id', paper.course_id)
                  .maybeSingle();
                if (cRecord) {
                  courseData = cRecord;
                }
              } catch (_) {}
            }
          }

          const safeCode = resolveDisplayCourseCode({
            courseCode: paper.course_code,
            joinedCourseCode: courseData?.course_code,
            normalizedCode: paper.normalized_course_code,
            paperTitle: paper.title,
            courseTitle: courseData?.title,
            fallback: 'EXAM',
          });

          const rawQuestions = paper.past_paper_questions || [];
          const questions = filterAuthenticQuestions(rawQuestions);

          // Automatically purge stale upload-fallback synthetic placeholder rows so re-extraction runs cleanly
          if (rawQuestions.length > 0 && questions.length === 0) {
            try {
              await supabase
                .from('past_paper_questions')
                .delete()
                .eq('past_paper_id', paper.id);
            } catch {
              // Non-blocking cleanup
            }
          }
          
          let directPdfUrl: string | null = null;
          try {
            const { data: pageRows } = await supabase
              .from('past_paper_pages')
              .select('image_url')
              .eq('past_paper_id', paper.id)
              .limit(1);
            if (pageRows && pageRows.length > 0 && pageRows[0].image_url) {
              directPdfUrl = pageRows[0].image_url;
            }
          } catch (_) {}

          return NextResponse.json({
            ...paper,
            course_code: safeCode,
            normalized_course_code: safeCode.replace(/[^A-Z0-9]/g, ''),
            courses: courseData ? {
              ...courseData,
              course_code: safeCode,
            } : {
              id: paper.course_id || null,
              course_code: safeCode,
              title: paper.title || 'Past Examination Paper',
              colour: '#00004E',
            },
            past_paper_questions: questions,
            download_url: paper.file_url || directPdfUrl || `/api/v1/past-questions/download?id=${paper.id}`,
          });
        }
      } catch (uuidErr: any) {
        console.warn('[API /api/v1/past-questions/[id]] DB lookup notice:', uuidErr.message);
      }
    }

    // 2. Archive-id resolution (banked papers only)
    try {
      let decodedPath = '';
      try {
        decodedPath = Buffer.from(paperId, 'base64').toString('utf-8');
      } catch (_) {
        decodedPath = paperId;
      }

      const cleanTitle = normalizePastPaperTitle(decodedPath || paperId);
      const detectedCode = extractCourseCode(cleanTitle);

      // Check if this archive paper has already been ingested into the DB
      // by matching on archive id or normalized title+course_code
      let ingestedPaper: any = null;
      let ingestedQuestions: any[] = [];
      try {
        const { data: archiveRows } = await supabase
          .from('past_papers')
          .select('id, title, course_code, year, file_url, past_paper_questions(id, question_number, text_content, extracted_topic, marks_available)')
          .or(`archive_file_id.eq.${paperId},title.eq.${cleanTitle}`)
          .limit(1);
        if (archiveRows && archiveRows.length > 0) {
          ingestedPaper = archiveRows[0];
          ingestedQuestions = filterAuthenticQuestions(
            Array.isArray(ingestedPaper.past_paper_questions)
              ? ingestedPaper.past_paper_questions
              : []
          );
        }
      } catch (_) {}

      // Attempt to link to user's registered courses if session exists
      let matchingCourse: any = null;
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data: userCourses } = await supabase
            .from('courses')
            .select('id, course_code, title, colour')
            .eq('user_id', user.id);

          const cleanCodeOnly = (detectedCode || '').replace(/\s+/g, '').toUpperCase();
          matchingCourse = (userCourses || []).find((c) => {
            const cCodeClean = (c.course_code || '').replace(/\s+/g, '').toUpperCase();
            return cCodeClean && (cCodeClean === cleanCodeOnly || cleanTitle.toUpperCase().includes(cCodeClean));
          });
        }
      } catch (_) {}

      const isMidterm = cleanTitle.toLowerCase().includes('mid') || cleanTitle.toLowerCase().includes('interim');
      const courseCode = resolveDisplayCourseCode({
        courseCode: matchingCourse?.course_code,
        joinedCourseCode: matchingCourse?.course_code,
        paperTitle: cleanTitle,
        fallback: detectedCode || 'EXAM',
      });

      // If we have an ingested paper with its own UUID, redirect response
      // to the UUID record so the UI benefits from full DB-backed paper data.
      if (ingestedPaper && ingestedPaper.id) {
        let directPdfUrl: string | null = null;
        try {
          const { data: pageRows } = await supabase
            .from('past_paper_pages')
            .select('image_url')
            .eq('past_paper_id', ingestedPaper.id)
            .limit(1);
          if (pageRows && pageRows.length > 0 && pageRows[0].image_url) {
            directPdfUrl = pageRows[0].image_url;
          }
        } catch (_) {}

        return NextResponse.json({
          id: ingestedPaper.id,
          course_id: matchingCourse ? matchingCourse.id : null,
          course_code: courseCode,
          normalized_course_code: courseCode.replace(/[^A-Z0-9]/g, ''),
          title: ingestedPaper.title || cleanTitle,
          year: parseYear(ingestedPaper.year || cleanTitle),
          exam_type: isMidterm ? 'mid-semester' : 'end-semester',
          status: 'ready',
          created_at: new Date().toISOString(),
          download_url: ingestedPaper.file_url || directPdfUrl || `/api/v1/past-questions/download?id=${encodeURIComponent(paperId)}`,
          source: 'archive_ingested',
          courses: matchingCourse ? {
            id: matchingCourse.id,
            course_code: courseCode,
            title: matchingCourse.title,
            colour: matchingCourse.colour || '#00004E',
          } : {
            id: 'official',
            course_code: courseCode,
            title: cleanTitle,
            colour: '#00004E',
          },
          past_paper_questions: ingestedQuestions,
        });
      }

      // No banked row and no archive fallback: be honest instead of returning a
      // phantom paper whose file can never load.
      return NextResponse.json(
        {
          error: 'not_in_bank',
          message:
            'This paper is not in your local bank yet. New papers are added by the daily sync.',
          id: paperId,
          title: cleanTitle,
          course_code: courseCode,
        },
        { status: 404 }
      );
    } catch (parseErr: any) {
      console.error('[API /api/v1/past-questions/[id]] Parsing error:', parseErr);
      return NextResponse.json({ error: 'Past question paper not found' }, { status: 404 });
    }
  } catch (err: any) {
    console.error('[API /api/v1/past-questions/[id]] Fatal error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const params = await props.params;
    const paperId = params.id;
    if (!paperId) {
      return NextResponse.json({ error: 'Missing past question id' }, { status: 400 });
    }

    const supabase = await createClient();
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const targetCourseId = body.courseId;
    const customTitle = body.title ? String(body.title).trim() : null;

    if (!targetCourseId || typeof targetCourseId !== 'string') {
      return NextResponse.json({ error: 'Target courseId is required' }, { status: 400 });
    }

    // Verify that the user owns the destination course
    const { data: targetCourse, error: courseErr } = await supabase
      .from('courses')
      .select('id, course_code, title, colour')
      .eq('id', targetCourseId)
      .eq('user_id', user.id)
      .maybeSingle();

    if (courseErr || !targetCourse) {
      return NextResponse.json({ error: 'Course not found or unauthorized' }, { status: 404 });
    }

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paperId);
    const normalizedCode = (targetCourse.course_code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const selection = `
      *,
      courses(id, course_code, title, colour)
    `;

    // 1. Move a paper the caller actually owns. The ownership predicate is part
    //    of the UPDATE so a user can never seize someone else's paper.
    if (isUuid) {
      const updatePayload: Record<string, any> = {
        course_id: targetCourse.id,
        course_code: targetCourse.course_code,
        normalized_course_code: normalizedCode,
      };
      if (customTitle) {
        updatePayload.title = customTitle;
      }

      const { data: updatedPaper, error: updateErr } = await supabase
        .from('past_papers')
        .update(updatePayload)
        .eq('id', paperId)
        .eq('user_id', user.id)
        .select(selection)
        .maybeSingle();

      if (updateErr) {
        console.error('[PATCH] Owned paper update failed:', updateErr);
        return NextResponse.json({ error: 'Failed to reassign paper course' }, { status: 500 });
      }

      if (updatedPaper) {
        return NextResponse.json({
          ok: true,
          paper: updatedPaper,
          message: `Paper successfully moved to ${targetCourse.course_code}: ${targetCourse.title}`,
        });
      }
    }

    // 2. Shared central-bank rows are read-only for users. "Moving" one means
    //    creating a private copy, never re-owning the shared row (which would
    //    delete it from the bank for every other student).
    let bankQuery = supabase
      .from('past_papers')
      .select('*')
      .is('user_id', null);

    bankQuery = isUuid
      ? bankQuery.eq('id', paperId)
      : bankQuery.eq('archive_file_id', paperId);

    const { data: bankRow, error: bankErr } = await bankQuery.limit(1).maybeSingle();

    if (bankErr) {
      console.error('[PATCH] Bank lookup failed:', bankErr);
      return NextResponse.json({ error: 'Failed to reassign paper course' }, { status: 500 });
    }

    if (!bankRow) {
      if (!isUuid) {
        return NextResponse.json(
          {
            error: 'not_in_bank',
            message:
              'This paper is not in your local bank yet, so it cannot be moved. It will arrive with the next daily sync.',
          },
          { status: 404 }
        );
      }
      // Row belongs to another user, or does not exist. Same response either way.
      return NextResponse.json({ error: 'Paper not found or unauthorized' }, { status: 404 });
    }

    // If the caller already imported this bank paper, move their existing copy
    // instead of creating duplicates.
    try {
      let existingQuery = supabase
        .from('past_papers')
        .select(selection)
        .eq('user_id', user.id);

      existingQuery = bankRow.archive_file_id
        ? existingQuery.eq('archive_file_id', bankRow.archive_file_id)
        : existingQuery.eq('title', bankRow.title || '');

      const { data: existing } = await existingQuery.limit(1).maybeSingle();

      if (existing?.id) {
        const { data: moved } = await supabase
          .from('past_papers')
          .update({
            course_id: targetCourse.id,
            course_code: targetCourse.course_code,
            normalized_course_code: normalizedCode,
            ...(customTitle ? { title: customTitle } : {}),
          })
          .eq('id', existing.id)
          .eq('user_id', user.id)
          .select(selection)
          .maybeSingle();

        if (moved) {
          return NextResponse.json({
            ok: true,
            paperId: moved.id,
            paper: moved,
            message: `Paper successfully moved to ${targetCourse.course_code}: ${targetCourse.title}`,
          });
        }
      }
    } catch (existingErr: any) {
      console.warn('[PATCH] Existing copy lookup notice:', existingErr?.message);
    }

    // Create the private copy. Identity/ownership columns are stripped; the
    // archive file id is retained so future resolves still work.
    const {
      id: _bankId,
      user_id: _bankUser,
      created_at: _bankCreatedAt,
      ...copyable
    } = bankRow as Record<string, any>;

    const { data: copy, error: copyErr } = await supabase
      .from('past_papers')
      .insert({
        ...copyable,
        course_id: targetCourse.id,
        course_code: targetCourse.course_code,
        normalized_course_code: normalizedCode,
        title: customTitle || bankRow.title,
        user_id: user.id,
      })
      .select(selection)
      .single();

    if (copyErr || !copy) {
      console.error('[PATCH] Bank copy failed:', copyErr);
      return NextResponse.json({ error: 'Failed to copy paper into your library' }, { status: 500 });
    }

    // Copy the bank paper's pages and extracted questions so the private paper
    // is self-contained. Failures here are non-blocking.
    try {
      const [{ data: bankPages }, { data: bankQuestions }] = await Promise.all([
        supabase.from('past_paper_pages').select('*').eq('past_paper_id', bankRow.id),
        supabase.from('past_paper_questions').select('*').eq('past_paper_id', bankRow.id),
      ]);

      if (bankPages && bankPages.length > 0) {
        await supabase.from('past_paper_pages').insert(
          bankPages.map(({ id: _id, past_paper_id: _pid, ...page }: any) => ({
            ...page,
            past_paper_id: copy.id,
          }))
        );
      }

      if (bankQuestions && bankQuestions.length > 0) {
        await supabase.from('past_paper_questions').insert(
          bankQuestions.map(({ id: _id, past_paper_id: _pid, ...question }: any) => ({
            ...question,
            past_paper_id: copy.id,
          }))
        );
      }
    } catch (copyChildErr: any) {
      console.warn('[PATCH] Child copy notice:', copyChildErr?.message);
    }

    return NextResponse.json({
      ok: true,
      paperId: copy.id,
      paper: copy,
      message: `Paper copied to ${targetCourse.course_code}: ${targetCourse.title}`,
    });
  } catch (err: any) {
    console.error('[API /api/v1/past-questions/[id] PATCH] Error:', err);
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}
