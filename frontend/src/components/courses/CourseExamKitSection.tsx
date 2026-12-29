'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Printer,
  Download,
  CheckCircle2,
  Circle,
  FileCheck2,
  Calendar,
  BookOpen,
  ArrowRight,
  Compass,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { CourseOutline } from '../../../../shared/lib/courseOutline';
import {
  buildCourseExamKit,
  buildPrintableCourseMarkdown,
  type ExamKitLecture,
  type ExamKitPaper,
  type ExamKitScope,
} from '../../../../shared/lib/examKit';

interface CourseExamKitSectionProps {
  courseId: string;
  courseCode?: string | null;
  courseTitle?: string | null;
  lectures: ExamKitLecture[];
  pastPapers: ExamKitPaper[];
  onSwitchToSyllabus?: () => void;
}

export function CourseExamKitSection({
  courseId,
  courseCode,
  courseTitle,
  lectures,
  pastPapers,
  onSwitchToSyllabus,
}: CourseExamKitSectionProps) {
  const [scope, setScope] = useState<ExamKitScope>('final');
  const [outline, setOutline] = useState<CourseOutline | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  const checkStorageKey = `unistudy:exam-kit-checks:v1:${courseId}:${scope}`;

  // Hydrate outline from local cache first, then SWR fetch
  useEffect(() => {
    let active = true;
    try {
      const cached = window.localStorage.getItem(`unistudy:course-outline:v1:${courseId}`);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed?.outline) setOutline(parsed.outline);
      }
    } catch {
      // ignore
    }

    fetch(`/api/courses/${courseId}/outline`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.outline) setOutline(data.outline);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [courseId]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(checkStorageKey);
      setChecked(raw ? JSON.parse(raw) : {});
    } catch {
      setChecked({});
    }
  }, [checkStorageKey]);

  const toggleCheck = (id: string) => {
    setChecked((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        window.localStorage.setItem(checkStorageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const kit = useMemo(
    () =>
      buildCourseExamKit({
        courseCode,
        courseTitle,
        outline,
        lectures,
        pastPapers,
        scope,
      }),
    [courseCode, courseTitle, outline, lectures, pastPapers, scope]
  );

  const completedCount = kit.checklist.filter((item) => checked[item.id]).length;
  const readinessPct =
    kit.checklist.length > 0 ? Math.round((completedCount / kit.checklist.length) * 100) : 0;

  const handleDownloadBooklet = () => {
    const md = buildPrintableCourseMarkdown(kit);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${kit.courseCode.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${kit.scope}-exam-kit.md`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Course Revision Booklet downloaded.');
  };

  return (
    <section className="space-y-8">
      {/* Header & Scope Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/60 pb-5 print:border-b-2 print:border-black">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono text-muted-foreground">
            <span className="font-semibold text-[#00004E] dark:text-[#D89A06]">{kit.courseCode}</span>
            <span>·</span>
            <span>{scope === 'midterm' ? 'Mid-Semester Kit' : 'Final Exam Kit'}</span>
            <span>·</span>
            <span className="tabular-nums font-semibold text-foreground">{readinessPct}% Ready</span>
          </div>
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            {kit.courseTitle} — Exam Prep Kit
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
            {(
              [
                { id: 'midterm', label: 'Mid-Semester' },
                { id: 'final', label: 'Final Exam' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScope(opt.id)}
                className={cn(
                  'px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer',
                  scope === opt.id
                    ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E]'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleDownloadBooklet}
            className="h-8 text-xs font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 mr-1.5" />
            Export .MD
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={() => window.print()}
            className="h-8 text-xs font-semibold bg-[#00004E] text-white hover:bg-[#00003E] dark:bg-[#D89A06] dark:text-[#00004E] cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 mr-1.5" />
            Print Course Revision PDF
          </Button>
        </div>
      </div>

      {/* Prompt to import syllabus if none exists yet */}
      {!outline && onSwitchToSyllabus && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border/60 pb-4 text-xs print:hidden">
          <span className="text-muted-foreground">
            Import your course outline PDF to unlock exact week-by-week Mid-Sem vs. Final scope and official assessment weights.
          </span>
          <button
            type="button"
            onClick={onSwitchToSyllabus}
            className="font-semibold text-[#00004E] dark:text-[#D89A06] hover:underline shrink-0 cursor-pointer"
          >
            Open Syllabus Tab →
          </button>
        </div>
      )}

      {/* Main 2-Column Editorial Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left (7 cols): Readiness Checklist + 7-Day Countdown */}
        <div className="lg:col-span-7 space-y-8">
          {/* Interactive Readiness Checklist */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
                Revision Checklist ({completedCount}/{kit.checklist.length})
              </h3>
              <div className="w-28 h-1.5 rounded-full bg-muted overflow-hidden print:hidden">
                <div
                  className="h-full bg-[#D89A06] transition-all"
                  style={{ width: `${readinessPct}%` }}
                />
              </div>
            </div>

            {kit.checklist.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 border-y border-border/60">
                Upload lecture decks, past papers, or a course outline to populate your exam checklist.
              </p>
            ) : (
              <div className="divide-y divide-border/60 border-y border-border/60">
                {kit.checklist.map((item) => {
                  const done = Boolean(checked[item.id]);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => toggleCheck(item.id)}
                      className="w-full py-3 flex items-start gap-3 text-left hover:bg-muted/30 transition-colors cursor-pointer"
                    >
                      {done ? (
                        <CheckCircle2 className="w-4 h-4 text-[#D89A06] shrink-0 mt-0.5" />
                      ) : (
                        <Circle className="w-4 h-4 text-muted-foreground/60 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p
                          className={cn(
                            'text-sm font-medium',
                            done ? 'line-through text-muted-foreground' : 'text-foreground'
                          )}
                        >
                          {item.label}
                        </p>
                        <p className="text-xs text-muted-foreground truncate">{item.sublabel}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 7-Day Countdown Revision Timetable */}
          <div className="space-y-3">
            <h3 className="text-xs font-mono uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" />
              7-Day Countdown Revision Plan
            </h3>
            <div className="divide-y divide-border/60 border-y border-border/60">
              {kit.countdownPlan.map((day) => (
                <div key={day.day} className="py-3.5 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4">
                  <div className="sm:col-span-3 font-mono text-xs font-semibold text-[#00004E] dark:text-[#D89A06]">
                    {day.label}
                  </div>
                  <div className="sm:col-span-9 space-y-1.5">
                    <p className="text-sm font-semibold text-foreground">{day.focus}</p>
                    <ul className="space-y-1 text-xs text-muted-foreground list-disc pl-4">
                      {day.tasks.map((t, i) => (
                        <li key={i}>{t}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right (5 cols): Matched Past Papers + Exam-Day Methodology */}
        <div className="lg:col-span-5 space-y-8">
          {/* Matched Past Papers */}
          <div className="space-y-3">
            <h3 className="text-xs font-mono uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <FileCheck2 className="w-3.5 h-3.5" />
              Matched Past Papers ({kit.matchedPapers.length})
            </h3>
            {kit.matchedPapers.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 border-y border-border/60">
                No past papers linked to this course yet. Upload one in the Past Papers tab to launch timed mocks.
              </p>
            ) : (
              <div className="divide-y divide-border/60 border-y border-border/60">
                {kit.matchedPapers.slice(0, 6).map((paper) => (
                  <div key={paper.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-foreground truncate">
                        {paper.title || `${kit.courseCode} ${paper.year || ''} Exam`}
                      </p>
                      <p className="text-[11px] font-mono text-muted-foreground">
                        {[paper.year, paper.exam_type].filter(Boolean).join(' · ') || 'Official Paper'}
                      </p>
                    </div>
                    <Link
                      href={`/dashboard/courses/${courseId}/past-papers/${paper.id}/attempt`}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#00004E] dark:text-[#D89A06] hover:underline shrink-0 print:hidden"
                    >
                      Mock
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Exam-Day Answering Methodology */}
          <div className="space-y-3">
            <h3 className="text-xs font-mono uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5" />
              Exam-Day Methodology
            </h3>
            <div className="divide-y divide-border/60 border-y border-border/60">
              {kit.methodology.map((step, i) => (
                <div key={i} className="py-3.5 space-y-1">
                  <p className="text-xs font-semibold text-foreground">{step.title}</p>
                  <p className="text-xs text-muted-foreground leading-relaxed">{step.detail}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Quick Links to Lecture Mind Maps & Cheat Sheets */}
          {kit.matchedLectures.length > 0 && (
            <div className="space-y-2.5 print:hidden">
              <h3 className="text-xs font-mono uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5" />
                Quick Visual Sheets
              </h3>
              <div className="divide-y divide-border/60 border-y border-border/60">
                {kit.matchedLectures.slice(0, 5).map((lec) => (
                  <div key={lec.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-foreground">{lec.title}</span>
                    <div className="flex items-center gap-3 shrink-0 font-semibold">
                      <Link
                        href={`/dashboard/courses/${courseId}/lectures/${lec.id}/cheat-sheet`}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        Sheet
                      </Link>
                      <Link
                        href={`/dashboard/courses/${courseId}/lectures/${lec.id}/mind-map`}
                        className="text-[#00004E] dark:text-[#D89A06] hover:underline"
                      >
                        Mind Map
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
