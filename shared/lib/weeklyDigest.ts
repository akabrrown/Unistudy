/**
 * Shared Weekly Revision Reminder email digest builder.
 * Pure, deterministic, XSS-safe (escapes all user-supplied strings).
 */

export interface UpcomingExamItem {
  title: string;
  courseCode?: string | null;
  daysUntil: number;
}

export interface WeakCourseItem {
  courseCode?: string | null;
  title: string;
  avgScore: number;
}

export interface WeeklyDigestInput {
  studentName?: string | null;
  appUrl: string;
  dueFlashcards: number;
  upcomingExams: UpcomingExamItem[];
  weakCourses: WeakCourseItem[];
}

export interface WeeklyDigestEmail {
  subject: string;
  html: string;
  text: string;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function shouldSendWeeklyDigest(input: {
  dueFlashcards: number;
  upcomingExams: UpcomingExamItem[];
  weakCourses: WeakCourseItem[];
}): boolean {
  return (
    input.dueFlashcards > 0 ||
    input.upcomingExams.length > 0 ||
    input.weakCourses.length > 0
  );
}

export function buildWeeklyRevisionDigest(input: WeeklyDigestInput): WeeklyDigestEmail {
  const safeFirstName =
    escapeHtml(String(input.studentName || '').trim().split(/\s+/)[0] || 'Student');
  const cleanAppUrl = input.appUrl.replace(/\/+$/, '');
  const dashboardUrl = `${cleanAppUrl}/dashboard`;
  const firstExam = input.upcomingExams[0];

  const subject = firstExam
    ? `Weekly Revision: ${firstExam.courseCode || firstExam.title} in ${firstExam.daysUntil} day${firstExam.daysUntil === 1 ? '' : 's'}`
    : `Your Weekly Revision Plan — ${input.dueFlashcards} flashcards due`;

  const examsHtml =
    input.upcomingExams.length > 0
      ? `<div style="margin:18px 0;">
          <p style="margin:0 0 8px;font-size:12px;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;font-weight:700;">Upcoming Exams &amp; Deadlines</p>
          <ul style="margin:0;padding-left:18px;color:#0f172a;font-size:14px;line-height:1.6;">
            ${input.upcomingExams
              .slice(0, 4)
              .map(
                (ex) =>
                  `<li><strong>${escapeHtml(ex.title)}</strong> — in ${Math.max(0, Math.round(ex.daysUntil))} day${ex.daysUntil === 1 ? '' : 's'}</li>`
              )
              .join('')}
          </ul>
        </div>`
      : '';

  const weakHtml =
    input.weakCourses.length > 0
      ? `<div style="margin:18px 0;">
          <p style="margin:0 0 8px;font-size:12px;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;font-weight:700;">Priority Topics to Strengthen</p>
          <ul style="margin:0;padding-left:18px;color:#0f172a;font-size:14px;line-height:1.6;">
            ${input.weakCourses
              .slice(0, 3)
              .map(
                (c) =>
                  `<li><strong>${escapeHtml([c.courseCode, c.title].filter(Boolean).join(' — '))}</strong> (recent avg: ${Math.round(c.avgScore)}%)</li>`
              )
              .join('')}
          </ul>
        </div>`
      : '';

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#00004E;padding:20px 24px;border-bottom:3px solid #D89A06;">
        <p style="margin:0;color:#D89A06;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;">UniStudy AI · Weekly Revision</p>
        <h1 style="margin:6px 0 0;color:#ffffff;font-size:20px;font-weight:600;">Ready for this week, ${safeFirstName}?</h1>
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
          You have <strong>${input.dueFlashcards}</strong> spaced-repetition flashcards due for review this week.
        </p>
        ${examsHtml}
        ${weakHtml}
        <div style="margin-top:24px;">
          <a href="${escapeHtml(dashboardUrl)}" style="display:inline-block;background:#00004E;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:8px;">
            Open Study Dashboard
          </a>
        </div>
      </div>
      <div style="padding:14px 24px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
        UniStudy AI · Manage email reminders anytime in Profile Settings.
      </div>
    </div>
  </body>
</html>`;

  const textLines: string[] = [
    `UniStudy AI — Weekly Revision Plan`,
    ``,
    `Hi ${String(input.studentName || 'Student').trim().split(/\s+/)[0]},`,
    `Flashcards due this week: ${input.dueFlashcards}`,
  ];
  if (input.upcomingExams.length > 0) {
    textLines.push('', 'Upcoming Exams & Deadlines:');
    for (const ex of input.upcomingExams.slice(0, 4)) {
      textLines.push(`- ${ex.title} (in ${Math.max(0, Math.round(ex.daysUntil))} days)`);
    }
  }
  if (input.weakCourses.length > 0) {
    textLines.push('', 'Priority Courses to Strengthen:');
    for (const c of input.weakCourses.slice(0, 3)) {
      textLines.push(
        `- ${[c.courseCode, c.title].filter(Boolean).join(' — ')} (${Math.round(c.avgScore)}%)`
      );
    }
  }
  textLines.push('', `Open Dashboard: ${dashboardUrl}`);

  return {
    subject,
    html,
    text: textLines.join('\n'),
  };
}
