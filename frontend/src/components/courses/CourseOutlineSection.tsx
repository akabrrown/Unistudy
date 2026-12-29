'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  Upload,
  FileText,
  Radio,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  PlayCircle,
  Loader2,
  Trash2,
  AlertCircle,
  CheckCircle2,
  BookOpen,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import {
  buildOutlineLiveSlides,
  buildOutlineNarrationContext,
  extractYouTubeVideoId,
  type CourseOutline,
  type OutlineWeek,
} from '../../../../shared/lib/courseOutline';

const UniLectureLivePlayer = dynamic(
  () =>
    import('@/components/live-lecture/UniLectureLivePlayer').then(
      (m) => m.UniLectureLivePlayer
    ),
  {
    ssr: false,
    loading: () => (
      <div className="p-6 text-xs text-muted-foreground flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-[#D89A06]" />
        Loading UniLecture Live...
      </div>
    ),
  }
);

interface CourseOutlineSectionProps {
  courseId: string;
  courseCode?: string | null;
  courseTitle?: string | null;
}

interface StoredOutlinePayload {
  outline: CourseOutline;
  sourceFilename?: string | null;
  updatedAt?: string | null;
}

const MAX_PDF_BYTES = 15 * 1024 * 1024;

function cacheKeyFor(courseId: string) {
  return `unistudy:course-outline:v1:${courseId}`;
}

export function CourseOutlineSection({
  courseId,
  courseCode,
  courseTitle,
}: CourseOutlineSectionProps) {
  const [outline, setOutline] = useState<CourseOutline | null>(null);
  const [sourceFilename, setSourceFilename] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [offlineMode, setOfflineMode] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [showPasteMode, setShowPasteMode] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [expandedWeeks, setExpandedWeeks] = useState<Record<number, boolean>>({});
  const [deleting, setDeleting] = useState(false);

  // Active UniLecture Live state for a selected syllabus week
  const [activeLiveWeek, setActiveLiveWeek] = useState<OutlineWeek | null>(null);
  const [liveSlideIndex, setLiveSlideIndex] = useState(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadOutline = useCallback(async () => {
    if (!courseId) return;
    setErrorMsg(null);

    // Local-first instant hydration (0ms)
    try {
      const cachedRaw = window.localStorage.getItem(cacheKeyFor(courseId));
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw) as StoredOutlinePayload;
        if (cached?.outline?.weeks?.length) {
          setOutline(cached.outline);
          setSourceFilename(cached.sourceFilename || null);
          setLoading(false);
        }
      }
    } catch {
      // Ignore storage read errors
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setOfflineMode(true);
      setLoading(false);
      return;
    }

    setOfflineMode(false);
    try {
      const res = await fetch(`/api/courses/${courseId}/outline`, {
        method: 'GET',
        cache: 'no-store',
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j?.error || 'Could not load course outline');
      }
      const data = await res.json();
      if (data?.outline) {
        setOutline(data.outline);
        setSourceFilename(data.sourceFilename || null);
        try {
          window.localStorage.setItem(
            cacheKeyFor(courseId),
            JSON.stringify({
              outline: data.outline,
              sourceFilename: data.sourceFilename || null,
              updatedAt: data.updatedAt || null,
            })
          );
        } catch {
          // Best-effort local cache
        }
      } else {
        setOutline(null);
        setSourceFilename(null);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load syllabus right now.');
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    void loadOutline();
  }, [loadOutline]);

  const handleFileUpload = async (file: File | null) => {
    setFieldError(null);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setFieldError('Please select a PDF file (.pdf).');
      return;
    }
    if (file.size === 0 || file.size > MAX_PDF_BYTES) {
      setFieldError('PDF must be under 15 MB.');
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch(`/api/courses/${courseId}/outline`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to parse course outline PDF.');
      }
      setOutline(data.outline);
      setSourceFilename(data.sourceFilename || file.name);
      try {
        window.localStorage.setItem(
          cacheKeyFor(courseId),
          JSON.stringify({
            outline: data.outline,
            sourceFilename: data.sourceFilename || file.name,
            updatedAt: data.updatedAt || new Date().toISOString(),
          })
        );
      } catch {
        // Best-effort cache
      }
      toast.success(`Syllabus imported (${data.outline?.weeks?.length || 0} weeks indexed).`);
    } catch (err: any) {
      const msg = err?.message || 'Failed to import course outline.';
      setFieldError(msg);
      toast.error(msg);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldError(null);
    const trimmed = pasteText.trim();
    if (trimmed.length < 40) {
      setFieldError('Paste at least 40 characters of your course outline.');
      return;
    }
    setUploading(true);
    try {
      const res = await fetch(`/api/courses/${courseId}/outline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: trimmed, filename: 'Pasted Course Outline' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to parse pasted outline.');
      }
      setOutline(data.outline);
      setSourceFilename(data.sourceFilename || 'Pasted Course Outline');
      setShowPasteMode(false);
      setPasteText('');
      try {
        window.localStorage.setItem(
          cacheKeyFor(courseId),
          JSON.stringify({
            outline: data.outline,
            sourceFilename: data.sourceFilename || 'Pasted Course Outline',
            updatedAt: data.updatedAt || new Date().toISOString(),
          })
        );
      } catch {
        // Best-effort cache
      }
      toast.success(`Syllabus imported (${data.outline?.weeks?.length || 0} weeks indexed).`);
    } catch (err: any) {
      const msg = err?.message || 'Failed to parse syllabus text.';
      setFieldError(msg);
      toast.error(msg);
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async () => {
    if (!outline || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/courses/${courseId}/outline`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not remove syllabus');
      setOutline(null);
      setSourceFilename(null);
      setActiveLiveWeek(null);
      try {
        window.localStorage.removeItem(cacheKeyFor(courseId));
      } catch {
        // ignore
      }
      toast.success('Course outline removed.');
    } catch {
      toast.error('Failed to remove course outline.');
    } finally {
      setDeleting(false);
    }
  };

  const toggleWeek = (weekNum: number) => {
    setExpandedWeeks((prev) => ({ ...prev, [weekNum]: !prev[weekNum] }));
  };

  const startLiveForWeek = (week: OutlineWeek) => {
    setActiveLiveWeek(week);
    setLiveSlideIndex(0);
  };

  const liveSlides = useMemo(() => {
    if (!outline || !activeLiveWeek) return [];
    return buildOutlineLiveSlides(outline, activeLiveWeek.weekNumber);
  }, [outline, activeLiveWeek]);

  const liveOutlineContext = useMemo(() => {
    if (!outline || !activeLiveWeek) return null;
    return buildOutlineNarrationContext(outline, activeLiveWeek.weekNumber);
  }, [outline, activeLiveWeek]);

  const activeLiveSlide = liveSlides[liveSlideIndex] || liveSlides[0] || null;
  const displayCourseName = [courseCode || outline?.courseCode, courseTitle || outline?.courseTitle]
    .filter(Boolean)
    .join(' — ');

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-14 w-full rounded-xl" />
        <Skeleton className="h-20 w-full rounded-xl" />
        <Skeleton className="h-20 w-full rounded-xl" />
        <Skeleton className="h-20 w-full rounded-xl" />
      </div>
    );
  }

  return (
    <section className="space-y-8">
      {/* Hidden file input reused for initial upload and replace */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => void handleFileUpload(e.target.files?.[0] || null)}
      />

      {offlineMode && (
        <div className="flex items-center justify-between border-b border-border/60 pb-3 text-xs text-muted-foreground">
          <span>Offline — showing cached course outline.</span>
          <button
            type="button"
            onClick={() => void loadOutline()}
            className="font-semibold text-foreground underline underline-offset-4 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {errorMsg && !outline && (
        <div className="flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <Button size="sm" variant="outline" onClick={() => void loadOutline()} className="h-7 text-xs">
            Retry
          </Button>
        </div>
      )}

      {/* Active UniLecture Live Studio (Outline-driven) */}
      {outline && activeLiveWeek && liveSlides.length > 0 && (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-5 py-3.5 bg-[#00004E]/[0.03] dark:bg-white/[0.02]">
            <div className="flex items-center gap-2.5 min-w-0">
              <Radio className="w-4 h-4 text-[#D89A06] shrink-0" />
              <span className="font-mono text-xs font-bold text-[#00004E] dark:text-[#D89A06]">
                {activeLiveWeek.weekRangeLabel}
              </span>
              <span className="text-muted-foreground text-xs" aria-hidden="true">·</span>
              <span className="text-sm font-semibold text-foreground truncate">
                {activeLiveWeek.title}
              </span>
              <span className="text-[11px] font-medium text-muted-foreground border-l border-border pl-2.5">
                Based on Course Outline
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveLiveWeek(null)}
              className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
              aria-label="Close live lecture"
            >
              <X className="w-4 h-4" />
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-border/60">
            {/* Left: Current Outline Slide Card */}
            <div className="lg:col-span-5 p-6 space-y-4">
              <div className="flex items-center justify-between text-xs font-mono text-muted-foreground">
                <span>
                  SLIDE {String(liveSlideIndex + 1).padStart(2, '0')} / {String(liveSlides.length).padStart(2, '0')}
                </span>
                <span>{outline.academicLevel || 'Course Syllabus'}</span>
              </div>
              {activeLiveSlide && (
                <div className="space-y-3 text-sm leading-relaxed text-foreground whitespace-pre-line">
                  {activeLiveSlide.raw_text}
                </div>
              )}
              {activeLiveWeek.resources.length > 0 && (
                <div className="pt-4 border-t border-border/60 space-y-2">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                    Lecturer Links for {activeLiveWeek.weekRangeLabel}
                  </p>
                  <div className="space-y-1.5">
                    {activeLiveWeek.resources.map((res, rIdx) => {
                      const ytId = extractYouTubeVideoId(res.url);
                      return ytId ? (
                        <Link
                          key={rIdx}
                          href={`/dashboard/youtube/watch/${ytId}`}
                          className="flex items-center gap-2 text-xs font-medium text-[#00004E] dark:text-[#D89A06] hover:underline"
                        >
                          <PlayCircle className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{res.title}</span>
                        </Link>
                      ) : (
                        <a
                          key={rIdx}
                          href={res.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2 text-xs font-medium text-foreground hover:underline"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate">{res.title}</span>
                        </a>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Right: UniLecture Live Voice Player */}
            <div className="lg:col-span-7 p-4">
              <UniLectureLivePlayer
                lectureId={`outline-${courseId}-w${activeLiveWeek.weekNumber}`}
                courseId={courseId}
                slides={liveSlides}
                slideIndex={liveSlideIndex}
                onSlideChange={setLiveSlideIndex}
                courseName={displayCourseName}
                outlineContext={liveOutlineContext}
                onClose={() => setActiveLiveWeek(null)}
              />
            </div>
          </div>
        </div>
      )}

      {/* Empty State: Import Course Outline PDF or Paste Text */}
      {!outline ? (
        <div className="max-w-2xl mx-auto py-8 space-y-6">
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold text-[#00004E] dark:text-white">
              Import Course Outline
            </h2>
            <p className="text-sm text-muted-foreground">
              Upload your department syllabus PDF to map weekly topics, lecturer video links, assessment weights, and outline-driven Live Lectures.
            </p>
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const dropped = e.dataTransfer.files?.[0] || null;
              void handleFileUpload(dropped);
            }}
            className="rounded-xl border border-dashed border-border hover:border-[#D89A06] transition-colors p-8 text-center space-y-4 bg-card"
          >
            <div className="mx-auto w-10 h-10 rounded-lg bg-[#00004E] text-[#D89A06] flex items-center justify-center">
              {uploading ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <Upload className="w-5 h-5" />
              )}
            </div>

            <div className="space-y-1">
              <p className="text-sm font-semibold text-foreground">
                {uploading ? 'Extracting weekly schedule, links, and outcomes...' : 'Drop Course Outline PDF here'}
              </p>
              <p className="text-xs text-muted-foreground">PDF up to 15 MB</p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <Button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="bg-[#00004E] text-white hover:bg-[#00003E] dark:bg-[#D89A06] dark:text-[#00004E] dark:hover:bg-[#C28905] text-xs font-semibold h-9 px-4 cursor-pointer"
              >
                {uploading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    Parsing PDF...
                  </>
                ) : (
                  <>
                    <FileText className="w-3.5 h-3.5 mr-1.5" />
                    Choose PDF
                  </>
                )}
              </Button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => setShowPasteMode((v) => !v)}
                className="text-xs font-medium text-muted-foreground hover:text-foreground underline underline-offset-4 cursor-pointer"
              >
                {showPasteMode ? 'Hide text input' : 'Or paste outline text'}
              </button>
            </div>
          </div>

          {fieldError && (
            <p role="alert" className="text-xs font-medium text-[#A32D2D] dark:text-red-400">
              {fieldError}
            </p>
          )}

          {showPasteMode && (
            <form onSubmit={handlePasteSubmit} noValidate className="space-y-3">
              <label htmlFor="outline-paste" className="block text-xs font-medium text-foreground">
                Syllabus text
              </label>
              <textarea
                id="outline-paste"
                rows={7}
                value={pasteText}
                onChange={(e) => {
                  setPasteText(e.target.value);
                  if (fieldError) setFieldError(null);
                }}
                aria-invalid={Boolean(fieldError)}
                placeholder="Paste weekly topics, learning outcomes, and assessment weights..."
                className="w-full rounded-xl border border-border bg-background p-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-[#D89A06]"
              />
              <div className="flex justify-end">
                <Button
                  type="submit"
                  disabled={uploading}
                  className="bg-[#00004E] text-white hover:bg-[#00003E] dark:bg-[#D89A06] dark:text-[#00004E] text-xs font-semibold h-9 px-4 cursor-pointer"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                      Extracting...
                    </>
                  ) : (
                    'Extract Syllabus'
                  )}
                </Button>
              </div>
            </form>
          )}
        </div>
      ) : (
        /* Populated Syllabus View (Linear / Notion editorial layout) */
        <div className="space-y-8">
          {/* Quiet Header Bar */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-border/60 pb-5">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-muted-foreground">
                {outline.courseCode && (
                  <span className="font-semibold text-[#00004E] dark:text-[#D89A06]">
                    {outline.courseCode}
                  </span>
                )}
                {outline.academicLevel && <span>· {outline.academicLevel}</span>}
                {outline.creditHours != null && <span>· {outline.creditHours} Credits</span>}
                {outline.leadInstructor && <span>· {outline.leadInstructor}</span>}
              </div>
              <h2 className="text-xl font-semibold tracking-tight text-foreground">
                {outline.courseTitle}
              </h2>
              {sourceFilename && (
                <p className="text-xs text-muted-foreground truncate max-w-xl">
                  Source: {sourceFilename}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="h-8 text-xs font-medium cursor-pointer"
              >
                {uploading ? (
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5 mr-1.5" />
                )}
                Replace PDF
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={deleting}
                onClick={() => void handleDelete()}
                className="h-8 text-xs text-muted-foreground hover:text-destructive cursor-pointer"
                aria-label="Remove course outline"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>

          {/* Assessment Weight Strip (tabular numbers, hairline rhythm) */}
          {outline.assessments.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
                Assessment Structure
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-y border-border/60 py-4">
                {outline.assessments.map((a, idx) => (
                  <div key={idx} className="space-y-0.5">
                    <div className="text-lg font-mono font-bold tabular-nums text-[#00004E] dark:text-white">
                      {a.weightPercent != null ? `${a.weightPercent}%` : '—'}
                    </div>
                    <div className="text-xs font-medium text-foreground">{a.label}</div>
                    {a.details && (
                      <div className="text-[11px] text-muted-foreground">{a.details}</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Weekly Schedule (Expandable Rows + Direct UniLecture Live Launcher) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
                Weekly Schedule ({outline.weeks.length})
              </h3>
            </div>

            <div className="divide-y divide-border/60 border-y border-border/60">
              {outline.weeks.map((wk) => {
                const isOpen = Boolean(expandedWeeks[wk.weekNumber]);
                const isLiveActive = activeLiveWeek?.weekNumber === wk.weekNumber;

                return (
                  <div key={`${wk.weekNumber}-${wk.title}`} className="py-3.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => toggleWeek(wk.weekNumber)}
                        className="flex items-start gap-3 text-left min-w-0 flex-1 cursor-pointer group"
                      >
                        <span className="mt-0.5 text-muted-foreground">
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </span>
                        <span className="font-mono text-xs font-semibold text-[#00004E] dark:text-[#D89A06] w-20 shrink-0 pt-0.5">
                          {wk.weekRangeLabel}
                        </span>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-foreground group-hover:text-[#00004E] dark:group-hover:text-[#D89A06] transition-colors">
                              {wk.title}
                            </span>
                            {wk.isExamWeek && (
                              <span className="text-[10px] font-mono font-semibold uppercase tracking-wide text-[#A32D2D] dark:text-[#D89A06]">
                                ● Exam / Revision
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground font-mono">
                            {wk.topics.length} topics
                            {wk.resources.length > 0 ? ` · ${wk.resources.length} links` : ''}
                            {wk.exercises.length > 0 ? ` · ${wk.exercises.length} exercise` : ''}
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-2 pl-7 sm:pl-0 shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          variant={isLiveActive ? 'default' : 'outline'}
                          onClick={() => startLiveForWeek(wk)}
                          className={cn(
                            'h-8 text-xs font-semibold gap-1.5 cursor-pointer',
                            isLiveActive
                              ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E]'
                              : 'border-border hover:border-[#D89A06] text-foreground'
                          )}
                        >
                          <Radio className="w-3.5 h-3.5 text-[#D89A06]" />
                          {isLiveActive ? 'Live Active' : 'Live Lecture'}
                        </Button>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="mt-3 pl-7 sm:pl-[6.75rem] space-y-4 text-xs">
                        {wk.topics.length > 0 && (
                          <ul className="space-y-1.5 text-foreground/90 list-disc pl-4">
                            {wk.topics.map((t, i) => (
                              <li key={i}>{t}</li>
                            ))}
                          </ul>
                        )}

                        {wk.exercises.length > 0 && (
                          <div className="space-y-1">
                            <p className="font-mono uppercase tracking-wider text-[11px] text-muted-foreground">
                              Hands-on Exercises
                            </p>
                            <ul className="space-y-1 text-foreground">
                              {wk.exercises.map((ex, i) => (
                                <li key={i} className="flex items-start gap-2">
                                  <CheckCircle2 className="w-3.5 h-3.5 text-[#D89A06] shrink-0 mt-0.5" />
                                  <span>{ex}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {wk.resources.length > 0 && (
                          <div className="space-y-1.5">
                            <p className="font-mono uppercase tracking-wider text-[11px] text-muted-foreground">
                              Lecturer Video &amp; Reading Links
                            </p>
                            <div className="flex flex-col gap-1.5">
                              {wk.resources.map((res, rIdx) => {
                                const ytId = extractYouTubeVideoId(res.url);
                                return ytId ? (
                                  <Link
                                    key={rIdx}
                                    href={`/dashboard/youtube/watch/${ytId}`}
                                    className="inline-flex items-center gap-2 text-xs font-medium text-[#00004E] dark:text-[#D89A06] hover:underline w-fit"
                                  >
                                    <PlayCircle className="w-3.5 h-3.5 shrink-0" />
                                    <span>{res.title}</span>
                                  </Link>
                                ) : (
                                  <a
                                    key={rIdx}
                                    href={res.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-2 text-xs font-medium text-foreground hover:underline w-fit"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                                    <span>{res.title}</span>
                                  </a>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Learning Outcomes & Reading List */}
          {(outline.learningOutcomes.length > 0 || outline.readingList.length > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 pt-2">
              {outline.learningOutcomes.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
                    Learning Outcomes
                  </h3>
                  <ol className="space-y-2 text-xs text-foreground/90 list-decimal pl-4 leading-relaxed">
                    {outline.learningOutcomes.map((lo, idx) => (
                      <li key={idx}>{lo}</li>
                    ))}
                  </ol>
                </div>
              )}

              {outline.readingList.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5" />
                    Reading List
                  </h3>
                  <ul className="space-y-2 text-xs text-foreground/90 leading-relaxed">
                    {outline.readingList.map((book, idx) => (
                      <li key={idx} className="border-l-2 border-border pl-3">
                        {book}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
