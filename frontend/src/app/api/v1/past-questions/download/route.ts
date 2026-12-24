import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

// Bank-only: this route never contacts the UPSA-Virtual archive directly. Papers are
// ingested into the local Supabase bank by the scheduled sync job, and every
// request here is served from that bank.

function extractCourseCode(name: string): string {
  if (!name) return 'EXAM';
  const m = name.match(/([A-Z]{3,4}\s*\d{3})/i);
  return m ? m[1].toUpperCase().replace(/\s+/, '') : 'EXAM';
}

function parseYear(val: any): number {
  if (typeof val === 'number') return val;
  if (!val) return new Date().getFullYear();
  const m = String(val).match(/(\d{4})/);
  return m ? parseInt(m[1], 10) : new Date().getFullYear();
}

function generateExamHtmlDocument(paper: {
  title?: string;
  course_code?: string;
  year?: number | string;
  exam_type?: string;
  questions?: Array<{ question_number: string | number; text_content: string; marks_available?: number }>;
}): string {
  const title = paper.title || 'Official Examination Paper';
  const code = paper.course_code || 'EXAM';
  const year = paper.year || new Date().getFullYear();
  const examType = paper.exam_type === 'end-semester' ? 'End of Semester Examination' : (paper.exam_type || 'Degree Examination');
  const questions = paper.questions || [];

  const questionsHtml = questions.length > 0
    ? questions.map((q) => `
      <div class="question-block">
        <div class="question-header">
          <span class="question-num">Question ${escapeHtml(String(q.question_number))}</span>
          ${q.marks_available ? `<span class="marks">(${escapeHtml(String(q.marks_available))} marks)</span>` : ''}
        </div>
        <div class="question-body">${escapeHtml(q.text_content).replace(/\n/g, '<br/>')}</div>
      </div>
    `).join('\n')
    : `<div class="empty-notice"><p>Examination questions are being extracted. Please check the Extracted Trial Questions tab or refresh shortly.</p></div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(code)} - ${escapeHtml(title)} (${escapeHtml(String(year))})</title>
  <style>
    :root {
      --primary: #00004E;
      --accent: #D89A06;
      --bg: #FFFFFF;
      --text: #111827;
      --muted: #4B5563;
      --border: #E5E7EB;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0B0F19;
        --text: #F3F4F6;
        --muted: #9CA3AF;
        --border: #1F2937;
      }
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.6;
      padding: 32px 24px;
    }
    .paper-container {
      max-width: 840px;
      margin: 0 auto;
      background: var(--bg);
    }
    .header {
      text-align: center;
      border-bottom: 2px solid var(--primary);
      padding-bottom: 16px;
      margin-bottom: 24px;
    }
    .univ-name {
      font-size: 14px;
      font-weight: 700;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 4px;
    }
    .exam-title {
      font-size: 20px;
      font-weight: 800;
      color: var(--primary);
      margin-bottom: 6px;
    }
    .meta-bar {
      display: flex;
      justify-content: center;
      gap: 16px;
      font-size: 13px;
      font-weight: 600;
      color: var(--muted);
      text-transform: uppercase;
    }
    .instructions {
      background: var(--border);
      opacity: 0.85;
      padding: 12px 16px;
      border-radius: 8px;
      font-size: 13px;
      margin-bottom: 24px;
      border-left: 3px solid var(--accent);
    }
    .question-block {
      margin-bottom: 24px;
      padding-bottom: 20px;
      border-bottom: 1px solid var(--border);
    }
    .question-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
    }
    .question-num {
      font-weight: 700;
      font-size: 15px;
      color: var(--primary);
    }
    .marks {
      font-size: 13px;
      font-weight: 600;
      color: var(--muted);
    }
    .question-body {
      font-size: 14px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .empty-notice {
      text-align: center;
      padding: 48px 16px;
      color: var(--muted);
      font-size: 14px;
    }
    @media print {
      body { padding: 0; background: #fff; color: #000; }
      .instructions { border-left-color: #000; }
    }
  </style>
</head>
<body>
  <div class="paper-container">
    <div class="header">
      <div class="univ-name">University Examination Repository</div>
      <h1 class="exam-title">${escapeHtml(code)}: ${escapeHtml(title)}</h1>
      <div class="meta-bar">
        <span>Year: ${escapeHtml(String(year))}</span>
        <span>&bull;</span>
        <span>${escapeHtml(examType)}</span>
      </div>
    </div>
    <div class="instructions">
      <strong>INSTRUCTIONS:</strong> Answer the required questions as indicated. Write clearly and show all relevant working.
    </div>
    ${questionsHtml}
  </div>
</body>
</html>`;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export async function GET(req: NextRequest) {
  try {
    const paperId = req.nextUrl.searchParams.get('id') || req.nextUrl.searchParams.get('paperId');

    if (!paperId) {
      return NextResponse.json({ error: 'Missing past question paper id (?id=...)' }, { status: 400 });
    }

    const supabase = await createClient();
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paperId);
    let candidatePdfUrl: string | null = null;
    let paperTitle = 'past-question';
    let courseCodeHint = 'EXAM';
    let paperYear = new Date().getFullYear();
    let paperRecord: any = null;
    let resolvedPaperId: string | null = isUuid ? paperId : null;

    // 1. Resolve the paper from the local bank only. Non-UUID ids are legacy
    // archive ids, matched against the stored archive id column.
    const paperSelect =
      '*, past_paper_pages!past_paper_pages_past_paper_id_fkey(image_url), past_paper_questions(id, question_number, text_content, marks_available)';

    try {
      const query = supabase.from('past_papers').select(paperSelect);
      const { data: paper } = isUuid
        ? await query.eq('id', paperId).maybeSingle()
        : await query.eq('archive_file_id', paperId).limit(1).maybeSingle();
      paperRecord = paper;
      if (paperRecord?.id) resolvedPaperId = paperRecord.id;
    } catch (dbErr: any) {
      console.warn('[download] Supabase user lookup notice:', dbErr.message);
    }

    // Fall back to the service role only for shared bank rows (user_id IS NULL).
    // The authenticated lookup above already covers the caller's own papers
    // through RLS; a service-role lookup must never expose another student's
    // private upload.
    if (!paperRecord) {
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
      if (serviceKey && supaUrl) {
        try {
          const { createClient: createServiceClient } = await import('@supabase/supabase-js');
          const adminSupa = createServiceClient(supaUrl, serviceKey);
          const baseQuery = adminSupa
            .from('past_papers')
            .select(paperSelect)
            .is('user_id', null);
          const { data: adminPaper } = isUuid
            ? await baseQuery.eq('id', paperId).maybeSingle()
            : await baseQuery.eq('archive_file_id', paperId).limit(1).maybeSingle();
          if (adminPaper) {
            paperRecord = adminPaper;
            if (adminPaper.id) resolvedPaperId = adminPaper.id;
          }
        } catch (adminErr: any) {
          console.warn('[download] Supabase admin lookup notice:', adminErr.message);
        }
      }
    }

    if (!paperRecord) {
      return NextResponse.json(
        {
          error: 'not_in_bank',
          message:
            'This paper is not in your local bank yet. New papers are synced automatically once a day.',
        },
        { status: 404 }
      );
    }

    paperTitle = paperRecord.title || paperRecord.course_code || 'past-question';
    courseCodeHint = paperRecord.course_code || extractCourseCode(paperTitle);
    paperYear = paperRecord.year || parseYear(paperTitle);

    if (paperRecord.file_url) {
      candidatePdfUrl = paperRecord.file_url;
    } else if (paperRecord.pdf_url) {
      candidatePdfUrl = paperRecord.pdf_url;
    }

    if (!candidatePdfUrl) {
      const pages = paperRecord.past_paper_pages;
      if (Array.isArray(pages) && pages.length > 0 && pages[0]?.image_url) {
        candidatePdfUrl = pages[0].image_url;
      }
    }

    // Direct query for pages if relation didn't populate
    if (!candidatePdfUrl && resolvedPaperId) {
      try {
        const { data: pageRows } = await supabase
          .from('past_paper_pages')
          .select('image_url')
          .eq('past_paper_id', resolvedPaperId)
          .order('page_number', { ascending: true })
          .limit(1);
        if (pageRows && pageRows.length > 0 && pageRows[0]?.image_url) {
          candidatePdfUrl = pageRows[0].image_url;
        }
      } catch (_) {}
    }

    // Private for user-owned papers; only the shared central bank is cacheable.
    const cacheControl = paperRecord.user_id
      ? 'private, no-store, no-cache, must-revalidate'
      : 'public, max-age=86400, stale-while-revalidate=604800';

    // 2. If a stored PDF/image URL resolved, stream or redirect
    if (candidatePdfUrl) {
      try {
        const fileRes = await fetch(candidatePdfUrl);
        if (fileRes.ok) {
          const contentType = fileRes.headers.get('content-type') || 'application/pdf';
          const buffer = await fileRes.arrayBuffer();
          const headers = new Headers();
          headers.set('Content-Type', contentType);
          headers.set('Cache-Control', cacheControl);
          headers.set(
            'Content-Disposition',
            `inline; filename="${encodeURIComponent(paperTitle)}.pdf"`
          );
          return new NextResponse(buffer, { status: 200, headers });
        }
      } catch (streamErr: any) {
        console.warn('[download] Direct stream notice, redirecting:', streamErr.message);
      }
      return NextResponse.redirect(candidatePdfUrl);
    }

    // 3. Fallback: render a printable HTML paper from banked questions.
    const questions = Array.isArray(paperRecord.past_paper_questions)
      ? [...paperRecord.past_paper_questions].sort((a: any, b: any) =>
          String(a.question_number).localeCompare(String(b.question_number), undefined, { numeric: true })
        )
      : [];

    if (questions.length > 0) {
      const html = generateExamHtmlDocument({
        title: paperTitle,
        course_code: courseCodeHint,
        year: paperYear,
        exam_type: paperRecord.exam_type,
        questions,
      });

      const headers = new Headers();
      headers.set('Content-Type', 'text/html; charset=utf-8');
      headers.set('Cache-Control', cacheControl);
      return new NextResponse(html, { status: 200, headers });
    }

    return NextResponse.json(
      {
        error: 'paper_file_missing',
        message: 'This banked paper has no stored file yet. The daily sync will fill it in.',
      },
      { status: 404 }
    );
  } catch (err: any) {
    console.error('[API /api/v1/past-questions/download] Fatal error:', err);
    return NextResponse.json({ error: 'Server error retrieving past question PDF' }, { status: 500 });
  }
}
