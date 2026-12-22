'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { FileText, ArrowRight, AlertTriangle, DownloadCloud, ArrowLeft, RefreshCw } from 'lucide-react';
import { CourseUploadPastPaperButton } from '@/components/past-papers/CourseUploadPastPaperButton';
import { DeletePastPaperButton } from '@/components/past-papers/DeletePastPaperButton';
import { EmptyState } from '@/components/ui/empty-state';
import { normalizePastPaperTitle, resolveDisplayCourseCode } from '@/lib/past-papers/titleNormalizer';

interface CourseMeta {
  id: string;
  course_code: string | null;
  title: string | null;
}

interface PastPaperItem {
  id: string;
  course_id?: string | null;
  course_code?: string | null;
  title?: string | null;
  year?: number | null;
  exam_type?: string | null;
  created_at?: string | null;
  user_id?: string | null;
  isKlok?: boolean;
  download_url?: string | null;
  file_url?: string | null;
  question_count?: number;
}

interface WeaknessDrillItem {
  id: string;
  topic: string;
  mastered?: boolean;
}

function safeFormatDate(dateValue?: string | number | null): string {
  if (!dateValue) return 'Official Archive';
  const parsed = new Date(dateValue);
  if (Number.isNaN(parsed.getTime())) return 'Official Archive';
  return parsed.toLocaleDateString();
}

export default function CoursePastPapersPage() {
  const params = useParams<{ courseId: string }>();
  const courseId = params?.courseId || '';

  const [course, setCourse] = useState<CourseMeta | null>(null);
  const [papers, setPapers] = useState<PastPaperItem[]>([]);
  const [drills, setDrills] = useState<WeaknessDrillItem[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadCoursePastPapers = useCallback(async () => {
    if (!courseId) return;
    setLoading(true);
    setErrorMsg(null);

    try {
      // The auth session lives in httpOnly cookies that the browser Supabase
      // client cannot read, so course + paper reads go through the server APIs
      // (they authenticate from the request cookies).
      const coursesRes = await fetch('/api/courses', { cache: 'no-store' });
      const coursesJson = coursesRes.ok ? await coursesRes.json() : [];
      const allCourses: CourseMeta[] = Array.isArray(coursesJson)
        ? coursesJson
        : coursesJson?.data || [];
      const courseData = allCourses.find((c) => c.id === courseId) || null;
      setCourse(courseData);

      // Bank-only read: server API returns this course's papers (course_id
      // match OR exact normalized course-code match). It never calls KLOK.
      const papersRes = await fetch(
        `/api/v1/past-questions?courseId=${encodeURIComponent(courseId)}`,
        { cache: 'no-store' }
      );
      const papersJson = papersRes.ok ? await papersRes.json() : [];
      const rawPapers: PastPaperItem[] = Array.isArray(papersJson)
        ? papersJson
        : papersJson?.data || [];
      setPapers(rawPapers);

      // Weakness drills are attempt-derived; best-effort with the browser client.
      try {
        const supabase = createClient();
        const [{ data: authData }, { data: drillsData }] = await Promise.all([
          supabase.auth.getUser(),
          supabase
            .from('weakness_drills')
            .select('id, topic, mastered')
            .eq('course_id', courseId)
            .eq('mastered', false)
            .order('updated_at', { ascending: false }),
        ]);
        setCurrentUserId(authData?.user?.id || null);
        setDrills(Array.isArray(drillsData) ? drillsData : []);
      } catch {
        setDrills([]);
      }
    } catch (err: any) {
      console.error('[CoursePastPapersPage] Load error:', err);
      setErrorMsg(err?.message || 'Unable to load past papers right now.');
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    void loadCoursePastPapers();
  }, [loadCoursePastPapers]);

  return (
    <div className="max-w-5xl mx-auto py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Link href="/dashboard/courses" className="hover:text-foreground transition-colors">
              Courses
            </Link>
            <span>/</span>
            <Link
              href={`/dashboard/courses/${courseId}`}
              className="font-semibold text-primary hover:underline"
            >
              {course?.course_code || 'Course Workspace'}
            </Link>
            <span>/</span>
            <span className="text-foreground font-medium">Past Papers</span>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground">
              {course?.course_code ? `${course.course_code} Past Papers` : 'Course Past Papers'}
            </h1>
            <span className="px-2.5 py-0.5 rounded-full bg-muted text-xs font-mono font-bold text-foreground">
              {papers.length}
            </span>
          </div>
          {course?.title && (
            <p className="text-xs sm:text-sm text-muted-foreground">{course.title}</p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadCoursePastPapers()}
            disabled={loading}
            className="gap-1.5 text-xs cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {courseId && (
            <CourseUploadPastPaperButton
              courseId={courseId}
              onUploaded={() => void loadCoursePastPapers()}
            />
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs sm:text-sm text-destructive flex items-center justify-between">
          <span>{errorMsg}</span>
          <Button variant="outline" size="sm" onClick={() => void loadCoursePastPapers()}>
            Try Again
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Left Column: Papers List */}
        <div className="md:col-span-2 space-y-4">
          <h2 className="text-base font-bold flex items-center gap-2 text-foreground">
            <FileText className="w-4 h-4 text-primary" />
            Available Examination Papers
          </h2>

          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, idx) => (
                <Skeleton key={idx} className="h-28 rounded-xl" />
              ))}
            </div>
          ) : papers.length === 0 ? (
            <EmptyState
              title={`No past questions found for ${course?.course_code || 'this course'}`}
              description="Upload this semester's examination paper or mid-semester test PDF to unlock interactive mock exams and worked solutions."
              badge="Course Repository"
              icon={FileText}
            />
          ) : (
            <div className="grid gap-3.5">
              {papers.map((paper) => {
                const displayTitle =
                  normalizePastPaperTitle(paper.title) ||
                  `${paper.year || ''} ${paper.exam_type === 'end-semester' ? 'Final Exam' : 'Midterm'}`.trim();
                const downloadHref =
                  paper.download_url ||
                  `/api/v1/past-questions/download?id=${encodeURIComponent(paper.id)}`;

                return (
                  <div
                    key={paper.id}
                    className="group relative flex flex-col sm:flex-row sm:items-center justify-between p-4 bg-card border border-border/80 hover:border-primary/50 rounded-xl shadow-xs hover:shadow-md transition-all gap-4"
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-primary/10 text-primary border border-primary/20">
                          {resolveDisplayCourseCode({
                            courseCode: paper.course_code,
                            joinedCourseCode: course?.course_code,
                            paperTitle: paper.title,
                            courseTitle: course?.title,
                            fallback: course?.course_code || 'EXAM',
                          })}
                        </span>
                        <span className="text-xs font-semibold px-2 py-0.5 rounded bg-muted text-muted-foreground">
                          {paper.exam_type === 'end-semester' ? 'Final Examination' : 'Mid-Semester Exam'}
                        </span>
                        {paper.year && (
                          <span className="text-xs text-muted-foreground font-mono">
                            {paper.year}
                          </span>
                        )}
                        {!paper.file_url && !paper.question_count && (
                          <span className="text-[11px] px-2 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30 font-semibold">
                            File pending
                          </span>
                        )}
                      </div>
                      <h3 className="font-bold text-base text-foreground leading-snug group-hover:text-primary transition-colors break-words">
                        {displayTitle}
                      </h3>
                      <p className="text-xs text-muted-foreground flex items-center gap-2">
                        <span>{safeFormatDate(paper.created_at)}</span>
                        <span>•</span>
                        <span>Official University Paper</span>
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      {currentUserId && paper.user_id === currentUserId && (
                        <DeletePastPaperButton
                          paperId={paper.id}
                          paperTitle={displayTitle}
                          onDeleted={() => void loadCoursePastPapers()}
                        />
                      )}
                      <a href={downloadHref} target="_blank" rel="noopener noreferrer" download>
                        <Button variant="secondary" size="sm" className="gap-1.5 cursor-pointer border border-primary/20">
                          <DownloadCloud className="w-3.5 h-3.5 text-primary" />
                          <span>PDF</span>
                        </Button>
                      </a>
                      <Link href={`/dashboard/past-papers/${encodeURIComponent(paper.id)}?courseId=${encodeURIComponent(courseId)}`}>
                        <Button size="sm" className="gap-1.5 cursor-pointer shadow-xs font-semibold">
                          <span>Start Mock</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </Button>
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Column: Weakness Drills */}
        <div className="space-y-4">
          <div className="bg-card border border-border rounded-xl p-5 shadow-xs">
            <h3 className="font-bold text-sm flex items-center gap-2 mb-3 text-foreground">
              <AlertTriangle className="w-4 h-4 text-rose-500" />
              Course Weak Areas
            </h3>
            {drills.length === 0 ? (
              <p className="text-xs text-muted-foreground leading-relaxed">
                Attempt a timed past paper mock to automatically detect weak topics and generate 5-minute revision drills.
              </p>
            ) : (
              <div className="space-y-2.5">
                {drills.map((drill) => (
                  <div
                    key={drill.id}
                    className="p-3 bg-muted/25 rounded-xl border border-border/80 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground break-words">{drill.topic}</span>
                      <Link href={`/dashboard/courses/${courseId}/drills/${drill.id}`}>
                        <Button size="sm" variant="secondary" className="h-7 text-xs shrink-0 cursor-pointer">
                          Practice Drill
                        </Button>
                      </Link>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                      <div className="h-full w-1/3 rounded-full bg-[#D89A06]" />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
