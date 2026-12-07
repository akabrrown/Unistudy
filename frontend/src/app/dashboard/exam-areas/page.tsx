'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Filter,
  GraduationCap,
  Layers,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Target,
  Trash2,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFetch } from '@/lib/api/client';
import { getSlideThumbnailUrl } from '@/lib/images';
import { resolveCourseColor } from '@/lib/constants/courses';
import { hydrateWorkspaceState, saveWorkspaceState } from '@/lib/workspaceState';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { ExamFocusDialog } from '@/components/exam-focus/ExamFocusDialog';
import type {
  ExamFocusAreaSummary,
  ExamFocusCoverageGap,
  ExamFocusPracticeQuestion,
  ExamFocusQuestionMatch,
  ExamFocusSlideMatch,
} from '../../../../../shared/lib/examFocus';

export interface ExamFocusCourseOption {
  id: string;
  course_code?: string | null;
  title: string;
  colour?: string | null;
}

export interface GeneratedPracticeGroup {
  area: string;
  questions: ExamFocusPracticeQuestion[];
  created_at?: string;
}

export interface ExamFocusPack {
  id: string;
  user_id?: string;
  course_id: string;
  title: string;
  raw_areas_input: string;
  areas: string[];
  areas_hash: string;
  matched_slides: ExamFocusSlideMatch[];
  matched_questions: ExamFocusQuestionMatch[];
  generated_questions?: GeneratedPracticeGroup[];
  study_summary: ExamFocusAreaSummary[];
  coverage_gaps: ExamFocusCoverageGap[];
  created_at?: string;
  updated_at?: string;
  persisted?: boolean;
}

type MasteryStatus = 'mastered' | 'reviewing' | 'unstudied';

const OFFLINE_CACHE_PREFIX = 'unistudy_exam_focus_packs_v1_';
const MASTERY_STORAGE_PREFIX = 'unistudy_exam_area_mastery_';

function readOfflinePacks(courseId: string): ExamFocusPack[] {
  if (typeof window === 'undefined' || !courseId) return [];
  try {
    const raw = window.localStorage.getItem(`${OFFLINE_CACHE_PREFIX}${courseId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeOfflinePacks(courseId: string, packs: ExamFocusPack[]): void {
  if (typeof window === 'undefined' || !courseId) return;
  try {
    window.localStorage.setItem(`${OFFLINE_CACHE_PREFIX}${courseId}`, JSON.stringify(packs.slice(0, 15)));
  } catch {
    // ignore quota issues
  }
}

function parseMcqStemAndOptions(text: string): { stem: string; options: string[] } {
  const rx = /(?:^|\n)[ \t]*([A-Ea-e][.)][ \t]+.+)/g;
  const firstIdx = text.search(/(?:^|\n)[ \t]*[A-Ea-e][.)][ \t]+\S/);
  const stem = firstIdx > -1 ? text.slice(0, firstIdx).trim() : text.trim();
  const options: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = rx.exec(text)) !== null) {
    options.push(match[1].trim());
  }
  return { stem, options };
}

export default function ExamAreasPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const courseIdParam = searchParams.get('courseId');
  const packIdParam = searchParams.get('packId');
  const tabParam = searchParams.get('tab');

  const [courses, setCourses] = useState<ExamFocusCourseOption[]>([]);
  const [loadingCourses, setLoadingCourses] = useState(true);
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');

  const [packs, setPacks] = useState<ExamFocusPack[]>([]);
  const [loadingPacks, setLoadingPacks] = useState(false);
  const [activePackId, setActivePackId] = useState<string>('');

  const [activeTab, setActiveTab] = useState<'summary' | 'slides' | 'questions' | 'drills'>(
    (tabParam as any) || 'summary'
  );
  const [searchFilter, setSearchFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | MasteryStatus>('all');

  // Mastery checklist: areaName -> 'mastered' | 'reviewing' | 'unstudied'
  const [masteryMap, setMasteryMap] = useState<Record<string, MasteryStatus>>({});

  // Interactive drills state
  const [mcqSelections, setMcqSelections] = useState<Record<string, string>>({});
  const [revealedTheory, setRevealedTheory] = useState<Record<string, boolean>>({});
  const [generatingPracticeArea, setGeneratingPracticeArea] = useState<string | null>(null);

  // Builder dialog state
  const [isBuilderOpen, setIsBuilderOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const examFiltersHydratedRef = React.useRef(false);

  // Hydrate saved Exam Areas filters & active selection across refresh and login sessions
  useEffect(() => {
    let active = true;
    void (async () => {
      const { state } = await hydrateWorkspaceState<{
        selectedCourseId?: string;
        activePackId?: string;
        activeTab?: 'summary' | 'slides' | 'questions' | 'drills';
        searchFilter?: string;
        statusFilter?: 'all' | MasteryStatus;
      }>({ scope: 'exam_areas_filters' });
      if (!active) return;
      if (state) {
        if (!courseIdParam && state.selectedCourseId) setSelectedCourseId(state.selectedCourseId);
        if (!packIdParam && state.activePackId) setActivePackId(state.activePackId);
        if (!tabParam && state.activeTab) setActiveTab(state.activeTab);
        if (typeof state.searchFilter === 'string') setSearchFilter(state.searchFilter);
        if (state.statusFilter) setStatusFilter(state.statusFilter);
      }
      examFiltersHydratedRef.current = true;
    })();
    return () => {
      active = false;
    };
  }, [courseIdParam, packIdParam, tabParam]);

  useEffect(() => {
    if (!examFiltersHydratedRef.current) return;
    void saveWorkspaceState('exam_areas_filters', {
      selectedCourseId,
      activePackId,
      activeTab,
      searchFilter,
      statusFilter,
    });
  }, [selectedCourseId, activePackId, activeTab, searchFilter, statusFilter]);

  // Network offline detector
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncNetwork = () => setIsOffline(!window.navigator.onLine);
    syncNetwork();
    window.addEventListener('online', syncNetwork);
    window.addEventListener('offline', syncNetwork);
    return () => {
      window.removeEventListener('online', syncNetwork);
      window.removeEventListener('offline', syncNetwork);
    };
  }, []);

  // Fetch enrolled courses
  useEffect(() => {
    let mounted = true;
    async function loadCourses() {
      setLoadingCourses(true);
      try {
        const data = await apiFetch('/courses');
        if (mounted && Array.isArray(data)) {
          const list: ExamFocusCourseOption[] = data.map((c: any) => ({
            id: c.id,
            course_code: c.course_code || null,
            title: c.title || 'Untitled Course',
            colour: c.colour || null,
          }));
          setCourses(list);
          if (list.length > 0) {
            const initialId = courseIdParam && list.some((c) => c.id === courseIdParam)
              ? courseIdParam
              : list[0].id;
            setSelectedCourseId(initialId);
          }
        }
      } catch (err) {
        console.warn('Failed to load courses for exam areas:', err);
      } finally {
        if (mounted) setLoadingCourses(false);
      }
    }
    loadCourses();
    return () => {
      mounted = false;
    };
  }, [courseIdParam]);

  // Load packs when course changes
  const loadCoursePacks = useCallback(async (courseId: string, preferredPackId?: string) => {
    if (!courseId) return;
    setLoadingPacks(true);
    try {
      if (typeof window !== 'undefined' && !window.navigator.onLine) {
        const offlineList = readOfflinePacks(courseId);
        setPacks(offlineList);
        if (offlineList.length > 0) {
          const pick = preferredPackId && offlineList.some((p) => p.id === preferredPackId)
            ? preferredPackId
            : offlineList[0].id;
          setActivePackId(pick);
        } else {
          setActivePackId('');
        }
        return;
      }

      const res = await apiFetch(`/exam-focus/${courseId}`);
      const list: ExamFocusPack[] = Array.isArray(res) ? res : [];
      setPacks(list);
      writeOfflinePacks(courseId, list);
      if (list.length > 0) {
        const pick = preferredPackId && list.some((p) => p.id === preferredPackId)
          ? preferredPackId
          : list[0].id;
        setActivePackId(pick);
      } else {
        setActivePackId('');
      }
    } catch {
      const fallback = readOfflinePacks(courseId);
      setPacks(fallback);
      setActivePackId(fallback[0]?.id || '');
    } finally {
      setLoadingPacks(false);
    }
  }, []);

  useEffect(() => {
    if (selectedCourseId) {
      void loadCoursePacks(selectedCourseId, packIdParam || undefined);
    }
  }, [selectedCourseId, packIdParam, loadCoursePacks]);

  // Active pack object
  const activePack = useMemo(
    () => packs.find((p) => p.id === activePackId) || (packs.length > 0 ? packs[0] : null),
    [packs, activePackId]
  );

  const activeCourse = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) || null,
    [courses, selectedCourseId]
  );

  // Load mastery checklist from localStorage + user cloud workspace state
  useEffect(() => {
    if (!activePack) return;
    let localMap: Record<string, MasteryStatus> = {};
    try {
      const raw = localStorage.getItem(`${MASTERY_STORAGE_PREFIX}${activePack.id}`);
      if (raw) {
        localMap = JSON.parse(raw);
        setMasteryMap(localMap);
      } else {
        setMasteryMap({});
      }
    } catch {
      setMasteryMap({});
    }

    let mounted = true;
    void (async () => {
      const { state } = await hydrateWorkspaceState<{ packs?: Record<string, Record<string, MasteryStatus>> }>({
        scope: 'exam_areas_mastery',
      });
      if (!mounted || !state?.packs) return;
      const remotePackMap = state.packs[activePack.id];
      if (remotePackMap && Object.keys(remotePackMap).length > 0) {
        const merged = { ...remotePackMap, ...localMap };
        setMasteryMap(merged);
        try {
          localStorage.setItem(`${MASTERY_STORAGE_PREFIX}${activePack.id}`, JSON.stringify(merged));
        } catch {}
      }
    })();
    return () => {
      mounted = false;
    };
  }, [activePack]);

  const setAreaStatus = (area: string, status: MasteryStatus) => {
    if (!activePack) return;
    setMasteryMap((prev) => {
      const next = { ...prev, [area]: status };
      try {
        localStorage.setItem(`${MASTERY_STORAGE_PREFIX}${activePack.id}`, JSON.stringify(next));
      } catch {}
      void (async () => {
        const { state } = await hydrateWorkspaceState<{ packs?: Record<string, Record<string, MasteryStatus>> }>({
          scope: 'exam_areas_mastery',
        });
        const allPacks = { ...(state?.packs || {}), [activePack.id]: next };
        await saveWorkspaceState('exam_areas_mastery', { packs: allPacks }, { immediate: true });
      })();
      return next;
    });
  };

  // Readiness stats
  const masteryStats = useMemo(() => {
    if (!activePack || activePack.areas.length === 0) {
      return { mastered: 0, reviewing: 0, unstudied: 0, percent: 0, total: 0 };
    }
    const total = activePack.areas.length;
    let mastered = 0;
    let reviewing = 0;
    let unstudied = 0;

    activePack.areas.forEach((area) => {
      const st = masteryMap[area] || 'unstudied';
      if (st === 'mastered') mastered++;
      else if (st === 'reviewing') reviewing++;
      else unstudied++;
    });

    const percent = Math.round((mastered / total) * 100);
    return { mastered, reviewing, unstudied, percent, total };
  }, [activePack, masteryMap]);

  // Total marks available in questions
  const totalMarks = useMemo(() => {
    if (!activePack) return 0;
    return activePack.matched_questions.reduce((acc, q) => acc + (q.marks_available || 0), 0);
  }, [activePack]);

  // Total practice questions generated
  const totalGeneratedQuestions = useMemo(() => {
    if (!activePack?.generated_questions) return 0;
    return activePack.generated_questions.reduce((acc, g) => acc + (g.questions?.length || 0), 0);
  }, [activePack]);

  // Refresh matches
  const handleRefreshMatches = async () => {
    if (!activePack || isOffline) return;
    setIsRefreshing(true);
    try {
      const refreshed = (await apiFetch(`/exam-focus/${activePack.id}/refresh`, {
        method: 'POST',
      })) as ExamFocusPack;
      const next = packs.map((p) => (p.id === refreshed.id ? refreshed : p));
      setPacks(next);
      writeOfflinePacks(selectedCourseId, next);
      toast.success('Re-scraped latest slide and past-question matches.');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to refresh matches.');
    } finally {
      setIsRefreshing(false);
    }
  };

  // Delete pack
  const handleDeletePack = async () => {
    if (!activePack || isOffline) return;
    if (!confirm('Are you sure you want to delete this Exam Focus Pack?')) return;
    try {
      await apiFetch(`/exam-focus/${activePack.id}`, { method: 'DELETE' });
      const next = packs.filter((p) => p.id !== activePack.id);
      setPacks(next);
      writeOfflinePacks(selectedCourseId, next);
      setActivePackId(next[0]?.id || '');
      toast.success('Exam Focus Pack deleted.');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete pack.');
    }
  };

  // Generate targeted practice for an area
  const handleGeneratePractice = async (area: string) => {
    if (!activePack || isOffline) {
      if (isOffline) toast.error('Reconnect to generate practice questions.');
      return;
    }
    setGeneratingPracticeArea(area);
    try {
      const areaSlides = activePack.matched_slides.filter(
        (s) => s.area.toLowerCase() === area.toLowerCase()
      );
      const res = await apiFetch(`/exam-focus/${activePack.id}/generate-practice`, {
        method: 'POST',
        body: JSON.stringify({
          area,
          courseId: activePack.course_id,
          matchedSlidesFallback: areaSlides,
        }),
      });
      const updatedGroups: GeneratedPracticeGroup[] = Array.isArray(res?.generated_questions) && res.generated_questions.length > 0
        ? res.generated_questions
        : Array.isArray(res?.questions) && res.questions.length > 0
          ? [
              ...(activePack.generated_questions || []).filter(
                (g) => g.area.trim().toLowerCase() !== area.trim().toLowerCase()
              ),
              { area, questions: res.questions, created_at: new Date().toISOString() },
            ]
          : [];
      const nextPacks = packs.map((p) =>
        p.id === activePack.id ? { ...p, generated_questions: updatedGroups } : p
      );
      setPacks(nextPacks);
      writeOfflinePacks(selectedCourseId, nextPacks);
      setActiveTab('drills');
      toast.success(`Generated targeted drills for "${area}".`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not generate practice questions.');
    } finally {
      setGeneratingPracticeArea(null);
    }
  };

  // Filtered areas for Summary tab
  const filteredAreas = useMemo(() => {
    if (!activePack) return [];
    return activePack.areas.filter((area) => {
      const matchSearch = !searchFilter.trim() || area.toLowerCase().includes(searchFilter.toLowerCase());
      const st = masteryMap[area] || 'unstudied';
      const matchStatus = statusFilter === 'all' || st === statusFilter;
      return matchSearch && matchStatus;
    });
  }, [activePack, searchFilter, statusFilter, masteryMap]);

  // Filtered slides
  const filteredSlides = useMemo(() => {
    if (!activePack) return [];
    return activePack.matched_slides.filter((slide) => {
      if (!searchFilter.trim()) return true;
      const q = searchFilter.toLowerCase();
      return (
        slide.area.toLowerCase().includes(q) ||
        slide.lecture_title.toLowerCase().includes(q) ||
        slide.snippet.toLowerCase().includes(q)
      );
    });
  }, [activePack, searchFilter]);

  // Filtered questions
  const filteredQuestions = useMemo(() => {
    if (!activePack) return [];
    return activePack.matched_questions.filter((qItem) => {
      if (!searchFilter.trim()) return true;
      const q = searchFilter.toLowerCase();
      return (
        qItem.area.toLowerCase().includes(q) ||
        qItem.text_content.toLowerCase().includes(q) ||
        qItem.paper_title.toLowerCase().includes(q)
      );
    });
  }, [activePack, searchFilter]);

  // Trigger print
  const handlePrint = () => {
    if (typeof window !== 'undefined') {
      window.print();
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16 print:p-0 print:max-w-none">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border/80 pb-5 print:hidden">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#D89A06] animate-pulse" />
            <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
              <span>Exam Focus &amp; High-Yield Areas</span>
            </h1>
          </div>
          <p className="text-xs text-muted-foreground max-w-2xl">
            Lecturer exam areas permanently saved and cross-matched against your slides, official past examination papers, and AI practice drills.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={handlePrint}
            className="h-9 text-xs gap-1.5 border-border hover:bg-muted cursor-pointer"
            title="Print High-Yield Study Guide"
          >
            <Printer size={14} />
            <span>Print Guide</span>
          </Button>

          <Button
            size="sm"
            onClick={() => setIsBuilderOpen(true)}
            className="h-9 text-xs font-semibold gap-1.5 bg-[#00004E] text-white hover:bg-[#00004E]/90 cursor-pointer border border-[#D89A06]/50 shadow-xs"
          >
            <Plus size={14} className="text-[#D89A06]" />
            <span>Add Exam Areas</span>
          </Button>
        </div>
      </div>

      {/* Offline Alert */}
      {isOffline && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 flex items-center gap-2.5 text-xs text-amber-800 dark:text-amber-300 print:hidden">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>Offline mode: reviewing locally cached exam areas. Reconnect to generate new packs or practice questions.</span>
        </div>
      )}

      {/* Course Selector Ribbon */}
      <div className="space-y-2 print:hidden">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <GraduationCap className="w-4 h-4 text-primary" />
            Select Course:
          </span>
          {activeCourse && (
            <span className="text-xs font-mono text-muted-foreground">
              {packs.length} {packs.length === 1 ? 'pack' : 'packs'} saved
            </span>
          )}
        </div>

        {loadingCourses ? (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-10 w-44 rounded-xl shrink-0" />
            ))}
          </div>
        ) : courses.length > 0 ? (
          <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
            {courses.map((c) => {
              const isSelected = c.id === selectedCourseId;
              const color = resolveCourseColor(c.colour || undefined);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setSelectedCourseId(c.id);
                  }}
                  className={cn(
                    'inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer border shrink-0',
                    isSelected
                      ? 'bg-[#00004E] text-white border-[#D89A06] shadow-sm font-bold ring-2 ring-[#D89A06]/40'
                      : 'bg-card text-foreground border-border hover:border-[#D89A06]/60 hover:bg-muted/50'
                  )}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0 shadow-xs"
                    style={{ backgroundColor: color }}
                  />
                  {c.course_code && (
                    <span
                      className={cn(
                        'font-mono font-bold text-[11px]',
                        isSelected ? 'text-[#D89A06]' : 'text-primary'
                      )}
                    >
                      {c.course_code}
                    </span>
                  )}
                  <span className="max-w-[200px] truncate">{c.title}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="p-4 rounded-xl border border-dashed border-border text-center text-xs text-muted-foreground">
            No courses found. Create a course first in Courses &amp; Slides.
          </div>
        )}
      </div>

      {/* Main Content Area */}
      {loadingPacks ? (
        <div className="space-y-4 py-8">
          <Skeleton className="h-28 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      ) : activePack ? (
        <div className="space-y-6">
          {/* Active Pack Switcher & Readiness Bar */}
          <div className="rounded-2xl border border-border bg-card p-5 space-y-4 shadow-2xs print:border-none print:shadow-none print:p-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-primary/10 text-primary border border-primary/20">
                    {activeCourse?.course_code || 'COURSE'}
                  </span>
                  <h2 className="text-lg font-bold text-foreground">{activePack.title}</h2>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Last updated {new Date(activePack.updated_at || activePack.created_at || '').toLocaleDateString()} ·{' '}
                  {activePack.areas.length} Exam Focus Areas
                </p>
              </div>

              {/* Pack Selector if course has multiple packs */}
              <div className="flex items-center gap-2 shrink-0 print:hidden">
                {packs.length > 1 && (
                  <select
                    value={activePack.id}
                    onChange={(e) => setActivePackId(e.target.value)}
                    className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold outline-none cursor-pointer"
                  >
                    {packs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                )}

                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleRefreshMatches}
                  disabled={isRefreshing || isOffline}
                  className="h-8 text-xs gap-1 border-border hover:bg-muted"
                  title="Re-scan slides and past papers"
                >
                  <RefreshCw size={12} className={isRefreshing ? 'animate-spin text-primary' : ''} />
                  <span>Refresh</span>
                </Button>

                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleDeletePack}
                  className="text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                  title="Delete Pack"
                >
                  <Trash2 size={14} />
                </Button>
              </div>
            </div>

            {/* Exam Readiness Progress Bar */}
            <div className="bg-muted/40 rounded-xl p-4 border border-border/60 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground flex items-center gap-1.5">
                  <Sparkles size={14} className="text-[#D89A06]" />
                  <span>Exam Readiness Mastery:</span>
                  <span className="text-[#00004E] dark:text-[#D89A06] font-bold">
                    {masteryStats.percent}% Ready
                  </span>
                </span>
                <span className="text-muted-foreground font-mono text-[11px]">
                  {masteryStats.mastered} Mastered · {masteryStats.reviewing} In Progress · {masteryStats.unstudied} To Study
                </span>
              </div>

              <div className="w-full bg-border/60 h-2.5 rounded-full overflow-hidden flex">
                <div
                  className="bg-emerald-600 h-full transition-all duration-300"
                  style={{ width: `${(masteryStats.mastered / (masteryStats.total || 1)) * 100}%` }}
                  title="Mastered"
                />
                <div
                  className="bg-[#D89A06] h-full transition-all duration-300"
                  style={{ width: `${(masteryStats.reviewing / (masteryStats.total || 1)) * 100}%` }}
                  title="Reviewing"
                />
              </div>
            </div>

            {/* 4 Stat Metric Tiles */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-1">
              <div className="rounded-xl border border-border/80 bg-background p-3 flex items-center justify-between shadow-2xs">
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">Exam Areas</div>
                  <div className="text-lg font-bold font-mono text-foreground tabular-nums">{activePack.areas.length}</div>
                </div>
                <Target size={18} className="text-[#00004E] dark:text-[#D89A06]" />
              </div>

              <div className="rounded-xl border border-border/80 bg-background p-3 flex items-center justify-between shadow-2xs">
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">Matched Slides</div>
                  <div className="text-lg font-bold font-mono text-foreground tabular-nums">{activePack.matched_slides.length}</div>
                </div>
                <Layers size={18} className="text-blue-600 dark:text-blue-400" />
              </div>

              <div className="rounded-xl border border-border/80 bg-background p-3 flex items-center justify-between shadow-2xs">
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">Past Questions</div>
                  <div className="text-lg font-bold font-mono text-foreground tabular-nums">
                    {activePack.matched_questions.length}
                    <span className="text-[11px] font-normal text-muted-foreground"> ({totalMarks} mks)</span>
                  </div>
                </div>
                <FileText size={18} className="text-emerald-600 dark:text-emerald-400" />
              </div>

              <div className="rounded-xl border border-border/80 bg-background p-3 flex items-center justify-between shadow-2xs">
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">Coverage Gaps</div>
                  <div className="text-lg font-bold font-mono text-foreground tabular-nums">
                    {activePack.coverage_gaps.filter((g) => g.missing_slides || g.missing_questions).length}
                  </div>
                </div>
                <AlertTriangle size={18} className="text-amber-500" />
              </div>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-2 print:hidden">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setActiveTab('summary')}
                className={cn(
                  'px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer',
                  activeTab === 'summary'
                    ? 'bg-[#00004E] text-white shadow-xs font-bold'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                )}
              >
                <Target size={14} />
                <span>Areas &amp; Concepts ({activePack.areas.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('slides')}
                className={cn(
                  'px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer',
                  activeTab === 'slides'
                    ? 'bg-[#00004E] text-white shadow-xs font-bold'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                )}
              >
                <Layers size={14} />
                <span>Matched Slides ({activePack.matched_slides.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('questions')}
                className={cn(
                  'px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer',
                  activeTab === 'questions'
                    ? 'bg-[#00004E] text-white shadow-xs font-bold'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                )}
              >
                <FileText size={14} />
                <span>Past Questions ({activePack.matched_questions.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('drills')}
                className={cn(
                  'px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer',
                  activeTab === 'drills'
                    ? 'bg-[#00004E] text-white shadow-xs font-bold'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                )}
              >
                <Sparkles size={14} className="text-[#D89A06]" />
                <span>Targeted Drills ({totalGeneratedQuestions})</span>
              </button>
            </div>

            {/* Search filter input */}
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Filter by keyword..."
                className="h-8 pl-8 text-xs bg-background"
              />
              {searchFilter && (
                <button
                  type="button"
                  onClick={() => setSearchFilter('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          {/* TAB 1: High-Yield Summary & Mastery Checklist */}
          {activeTab === 'summary' && (
            <div className="space-y-4">
              {/* Mastery filter ribbon */}
              <div className="flex items-center gap-2 text-xs print:hidden">
                <span className="text-muted-foreground text-[11px] font-medium">Show:</span>
                {(['all', 'mastered', 'reviewing', 'unstudied'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={cn(
                      'px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-all cursor-pointer',
                      statusFilter === st
                        ? 'bg-foreground text-background border-foreground font-bold'
                        : 'bg-card text-muted-foreground border-border hover:text-foreground'
                    )}
                  >
                    {st === 'all' && `All (${activePack.areas.length})`}
                    {st === 'mastered' && `Mastered (${masteryStats.mastered})`}
                    {st === 'reviewing' && `In Progress (${masteryStats.reviewing})`}
                    {st === 'unstudied' && `To Study (${masteryStats.unstudied})`}
                  </button>
                ))}
              </div>

              {filteredAreas.length === 0 ? (
                <div className="py-12 text-center rounded-2xl border border-dashed border-border p-6 text-muted-foreground text-xs">
                  No exam areas match your search filter.
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredAreas.map((area, idx) => {
                    const summaryObj = activePack.study_summary.find(
                      (s) => s.area.toLowerCase() === area.toLowerCase()
                    );
                    const gapObj = activePack.coverage_gaps.find(
                      (g) => g.area.toLowerCase() === area.toLowerCase()
                    );
                    const slideCount = activePack.matched_slides.filter(
                      (s) => s.area.toLowerCase() === area.toLowerCase()
                    ).length;
                    const questionCount = activePack.matched_questions.filter(
                      (q) => q.area.toLowerCase() === area.toLowerCase()
                    ).length;
                    const status = masteryMap[area] || 'unstudied';
                    const hasDrills = (activePack.generated_questions || []).some(
                      (g) => g.area.toLowerCase() === area.toLowerCase() && (g.questions?.length || 0) > 0
                    );

                    return (
                      <div
                        key={idx}
                        className="rounded-2xl border border-border bg-card p-5 space-y-4 shadow-2xs hover:border-foreground/30 transition-all print:border-b print:rounded-none print:shadow-none"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border/50 pb-3">
                          <div className="flex items-start gap-2.5">
                            <span className="w-6 h-6 rounded-lg bg-[#00004E] text-[#D89A06] font-mono text-xs font-bold flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <div>
                              <h3 className="text-sm font-bold text-foreground">{area}</h3>
                              <div className="flex flex-wrap items-center gap-2 mt-1">
                                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                                  {slideCount} {slideCount === 1 ? 'slide' : 'slides'} cited
                                </span>
                                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                                  {questionCount} past {questionCount === 1 ? 'question' : 'questions'}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Mastery Checklist & Drill Trigger */}
                          <div className="flex items-center gap-2 shrink-0 print:hidden">
                            <div className="flex items-center p-0.5 rounded-lg border border-border bg-muted/40">
                              <button
                                type="button"
                                onClick={() => setAreaStatus(area, 'unstudied')}
                                className={cn(
                                  'px-2 py-1 rounded-md text-[10px] font-semibold transition-all',
                                  status === 'unstudied'
                                    ? 'bg-background text-foreground shadow-2xs font-bold'
                                    : 'text-muted-foreground hover:text-foreground'
                                )}
                              >
                                To Study
                              </button>
                              <button
                                type="button"
                                onClick={() => setAreaStatus(area, 'reviewing')}
                                className={cn(
                                  'px-2 py-1 rounded-md text-[10px] font-semibold transition-all',
                                  status === 'reviewing'
                                    ? 'bg-[#D89A06] text-white shadow-2xs font-bold'
                                    : 'text-muted-foreground hover:text-foreground'
                                )}
                              >
                                Reviewing
                              </button>
                              <button
                                type="button"
                                onClick={() => setAreaStatus(area, 'mastered')}
                                className={cn(
                                  'px-2 py-1 rounded-md text-[10px] font-semibold transition-all',
                                  status === 'mastered'
                                    ? 'bg-emerald-600 text-white shadow-2xs font-bold'
                                    : 'text-muted-foreground hover:text-foreground'
                                )}
                              >
                                Mastered
                              </button>
                            </div>

                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                if (hasDrills) {
                                  setActiveTab('drills');
                                } else {
                                  void handleGeneratePractice(area);
                                }
                              }}
                              disabled={generatingPracticeArea === area || (isOffline && !hasDrills)}
                              className="h-8 text-xs gap-1 border-border hover:bg-muted cursor-pointer"
                            >
                              {generatingPracticeArea === area ? (
                                <Loader2 size={12} className="animate-spin text-primary" />
                              ) : (
                                <Sparkles size={12} className="text-[#D89A06]" />
                              )}
                              <span>{hasDrills ? 'View Drills' : 'Practice Drills'}</span>
                            </Button>
                          </div>
                        </div>

                        {/* Gap Warning Banner if any */}
                        {gapObj && (gapObj.missing_slides || gapObj.missing_questions) && (
                          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                            <AlertTriangle size={15} className="shrink-0 text-amber-600 mt-0.5" />
                            <div>
                              <span className="font-bold">Coverage Alert: </span>
                              {gapObj.missing_slides && gapObj.missing_questions
                                ? 'No direct lecture slides or past questions matched this area. Ask your lecturer or check supplementary handouts.'
                                : gapObj.missing_slides
                                ? 'No slides directly matched this topic, but past questions exist. Review textbook chapters.'
                                : 'Taught in slides but has not appeared in recent past papers.'}
                            </div>
                          </div>
                        )}

                        {/* Summary & Core Concepts */}
                        {summaryObj?.high_yield_summary ? (
                          <div className="text-xs leading-relaxed text-foreground prose prose-sm dark:prose-invert max-w-none [&>p]:mb-2 [&>ul]:list-disc [&>ul]:pl-5 [&>strong]:text-primary">
                            <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                              {summaryObj.high_yield_summary}
                            </ReactMarkdown>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground italic">
                            Review the matched slides and past exam questions below to master this topic.
                          </p>
                        )}

                        {/* Key Concepts */}
                        {summaryObj?.key_concepts && summaryObj.key_concepts.length > 0 && (
                          <div className="bg-muted/30 rounded-xl p-3 border border-border/60 space-y-1.5">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                              Key Concepts &amp; Principles:
                            </span>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                              {summaryObj.key_concepts.map((concept: string, cIdx: number) => (
                                <div
                                  key={cIdx}
                                  className="text-xs bg-background p-2.5 rounded-lg border border-border/60 text-foreground"
                                >
                                  <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                                    {concept}
                                  </ReactMarkdown>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Exam Tips */}
                        {summaryObj?.exam_tips && (
                          <div className="bg-[#D89A06]/10 rounded-xl p-3 border border-[#D89A06]/30 text-xs text-foreground space-y-1">
                            <span className="font-bold text-[#00004E] dark:text-[#D89A06]">High-Yield Exam Tip: </span>
                            <span>{summaryObj.exam_tips}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Matched Slides Vault */}
          {activeTab === 'slides' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  Showing {filteredSlides.length} of {activePack.matched_slides.length} matched lecture slides
                </span>
              </div>

              {filteredSlides.length === 0 ? (
                <div className="py-12 text-center rounded-2xl border border-dashed border-border p-6 text-muted-foreground text-xs">
                  No slides match your search query.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredSlides.map((slide, sIdx) => (
                    <div
                      key={sIdx}
                      className="rounded-2xl border border-border bg-card overflow-hidden flex flex-col justify-between shadow-2xs hover:border-foreground/30 transition-all"
                    >
                      {/* Slide Thumbnail */}
                      <div className="relative aspect-video bg-muted/40 border-b border-border overflow-hidden">
                        {slide.image_url ? (
                          <img
                            src={getSlideThumbnailUrl(slide.image_url)}
                            alt={`Slide ${slide.slide_number}`}
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center text-muted-foreground text-xs p-4 text-center">
                            <Layers size={24} className="mb-1 opacity-50" />
                            <span>Slide {slide.slide_number}</span>
                          </div>
                        )}
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/75 text-white font-mono text-[10px] font-bold">
                          Slide {slide.slide_number}
                        </span>
                        <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-[#00004E] text-[#D89A06] font-mono text-[10px] font-bold border border-[#D89A06]/40">
                          {slide.area}
                        </span>
                      </div>

                      {/* Content & Snippet */}
                      <div className="p-4 space-y-2.5 flex-1 flex flex-col justify-between">
                        <div>
                          <h4 className="text-xs font-bold text-foreground line-clamp-1">
                            {slide.lecture_title || 'Lecture Slide'}
                          </h4>
                          {slide.week && (
                            <span className="text-[10px] text-muted-foreground font-mono">
                              Week {slide.week}
                            </span>
                          )}
                          <p className="text-[11px] text-muted-foreground line-clamp-3 mt-1.5 leading-relaxed bg-muted/20 p-2 rounded-lg border border-border/50">
                            {slide.snippet || 'Covers core concepts for this exam area.'}
                          </p>
                        </div>

                        {/* Jump to Slide button */}
                        <div className="pt-2 border-t border-border/50 flex items-center justify-between">
                          <span className="text-[10px] font-mono text-muted-foreground">
                            Match score: {Math.round(slide.score * 100)}%
                          </span>
                          <Link
                            href={`/dashboard/courses/${activePack.course_id}/lectures/${slide.lecture_id}?slide=${slide.slide_number - 1}`}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                          >
                            <span>Study Slide</span>
                            <ExternalLink size={11} />
                          </Link>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Matched Past Exam Questions */}
          {activeTab === 'questions' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  Showing {filteredQuestions.length} of {activePack.matched_questions.length} real past exam questions ({totalMarks} marks total)
                </span>
              </div>

              {filteredQuestions.length === 0 ? (
                <div className="py-12 text-center rounded-2xl border border-dashed border-border p-6 text-muted-foreground text-xs">
                  No past questions match your search query.
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredQuestions.map((q, qIdx) => {
                    const isRevealed = revealedTheory[`q_${q.question_id}`] || false;
                    return (
                      <div
                        key={qIdx}
                        className="rounded-2xl border border-border bg-card p-5 space-y-3 shadow-2xs hover:border-foreground/30 transition-all"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/50 pb-2.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-[#00004E] text-white">
                              Q{q.question_number}
                            </span>
                            <span className="text-xs font-bold text-foreground">{q.paper_title}</span>
                            {q.year && (
                              <span className="text-[10px] font-mono text-muted-foreground">({q.year})</span>
                            )}
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                              {q.area}
                            </span>
                          </div>

                          <span className="text-xs font-mono font-bold text-primary">
                            {q.marks_available ? `${q.marks_available} Marks` : 'Exam Question'}
                          </span>
                        </div>

                        {/* Question Text with KaTeX */}
                        <div className="text-xs leading-relaxed text-foreground prose prose-sm dark:prose-invert max-w-none">
                          <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                            {q.text_content}
                          </ReactMarkdown>
                        </div>

                        {/* Solution / Answer guidance reveal */}
                        <div className="pt-2 border-t border-border/50 flex items-center justify-between">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setRevealedTheory((prev) => ({
                                ...prev,
                                [`q_${q.question_id}`]: !isRevealed,
                              }))
                            }
                            className="h-7 text-xs text-muted-foreground hover:text-foreground"
                          >
                            {isRevealed ? 'Hide Model Outline' : 'Show Answer & Marking Scheme'}
                          </Button>
                          <span className="text-[10px] font-mono text-muted-foreground">
                            Topic: {q.extracted_topic || q.area}
                          </span>
                        </div>

                        {isRevealed && (
                          <div className="bg-muted/30 p-3 rounded-xl border border-border/60 text-xs text-muted-foreground space-y-1 animate-in fade-in">
                            <span className="font-bold text-foreground">Marking Criteria &amp; Expected Solution:</span>
                            <p>
                              Review the core definitions and step-by-step reasoning outlined in the slides for{' '}
                              <strong>{q.area}</strong>. State the formal definition, provide the proof/code mechanism, and discuss trade-offs.
                            </p>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: Interactive Practice Drills */}
          {activeTab === 'drills' && (
            <div className="space-y-6">
              {(!activePack.generated_questions || activePack.generated_questions.length === 0) ? (
                <div className="py-16 text-center rounded-2xl border border-dashed border-border p-6 space-y-4">
                  <Sparkles size={32} className="mx-auto text-[#D89A06] opacity-75" />
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-foreground">No targeted practice drills generated yet</h3>
                    <p className="text-xs text-muted-foreground max-w-md mx-auto">
                      Generate exam-style Multiple Choice and Theory questions strictly targeted to each specific exam focus area.
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2 pt-2">
                    {activePack.areas.slice(0, 4).map((area, i) => (
                      <Button
                        key={i}
                        size="sm"
                        variant="outline"
                        onClick={() => handleGeneratePractice(area)}
                        disabled={generatingPracticeArea === area || isOffline}
                        className="text-xs gap-1 border-border"
                      >
                        {generatingPracticeArea === area ? (
                          <Loader2 size={12} className="animate-spin text-primary" />
                        ) : (
                          <Plus size={12} />
                        )}
                        <span>Drills for {area}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-6">
                  {activePack.generated_questions.map((group, gIdx) => (
                    <div key={gIdx} className="space-y-3">
                      <div className="flex items-center justify-between border-b border-border/60 pb-2">
                        <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                          <Target size={15} className="text-[#00004E] dark:text-[#D89A06]" />
                          <span>{group.area}</span>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
                            {group.questions?.length || 0} questions
                          </span>
                        </h3>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleGeneratePractice(group.area)}
                          disabled={generatingPracticeArea === group.area || isOffline}
                          className="h-7 text-xs text-muted-foreground hover:text-foreground"
                        >
                          <RefreshCw size={11} className={generatingPracticeArea === group.area ? 'animate-spin' : ''} />
                          <span>Regenerate</span>
                        </Button>
                      </div>

                      <div className="space-y-3">
                        {group.questions.map((item, qIdx) => {
                          const itemKey = `${group.area}:${qIdx}`;
                          if (item.type === 'MCQ') {
                            const optionsList = Array.isArray(item.options) && item.options.length > 0
                              ? item.options
                              : parseMcqStemAndOptions(item.question).options;
                            const questionStem = Array.isArray(item.options) && item.options.length > 0
                              ? item.question
                              : parseMcqStemAndOptions(item.question).stem;
                            const selectedOption = mcqSelections[itemKey];
                            const correctLetter = item.correct_answer.trim().toUpperCase()[0];
                            const isAnswered = Boolean(selectedOption);

                            return (
                              <div
                                key={qIdx}
                                className="rounded-2xl border border-border bg-card p-5 space-y-3 shadow-2xs"
                              >
                                <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
                                  <span>MCQ Drill #{qIdx + 1}</span>
                                  {item.slide_citations && item.slide_citations.length > 0 ? (
                                    <span className="text-[10px] font-mono uppercase text-blue-600 dark:text-blue-400">
                                      Cites Slides: {item.slide_citations.join(', ')}
                                    </span>
                                  ) : null}
                                </div>

                                <div className="text-xs leading-relaxed font-medium text-foreground">
                                  <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                                    {questionStem}
                                  </ReactMarkdown>
                                </div>

                                <div className="space-y-2 pt-1">
                                  {optionsList.map((opt, oIdx) => {
                                    const letterMatch = opt.match(/^([A-Ea-e])[.)]/);
                                    const optLetter = (letterMatch?.[1] || String.fromCharCode(65 + oIdx)).toUpperCase();
                                    const isSelected = selectedOption === optLetter;
                                    const isCorrect = isAnswered && optLetter === correctLetter;
                                    const isWrong = isAnswered && isSelected && optLetter !== correctLetter;

                                    return (
                                      <button
                                        key={oIdx}
                                        type="button"
                                        onClick={() => {
                                          if (!isAnswered) {
                                            setMcqSelections((prev) => ({ ...prev, [itemKey]: optLetter }));
                                          }
                                        }}
                                        disabled={isAnswered}
                                        className={cn(
                                          'w-full text-left p-3 rounded-xl border text-xs transition-all flex items-center justify-between cursor-pointer',
                                          isCorrect
                                            ? 'bg-emerald-500/15 border-emerald-500 text-emerald-900 dark:text-emerald-100 font-semibold'
                                            : isWrong
                                            ? 'bg-destructive/15 border-destructive text-destructive font-semibold'
                                            : isSelected
                                            ? 'bg-muted border-foreground/40'
                                            : 'bg-background border-border hover:bg-muted/50'
                                        )}
                                      >
                                        <span>{opt}</span>
                                        {isCorrect && <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />}
                                        {isWrong && <XCircle size={14} className="text-destructive shrink-0" />}
                                      </button>
                                    );
                                  })}
                                </div>

                                {isAnswered && item.explanation && (
                                  <div className="bg-muted/30 p-3 rounded-xl border border-border/60 text-xs text-muted-foreground space-y-1 animate-in fade-in">
                                    <span className="font-bold text-foreground">
                                      {selectedOption === correctLetter ? '✅ Correct! ' : '❌ Incorrect. '}
                                      Explanation:
                                    </span>
                                    <p>{item.explanation}</p>
                                  </div>
                                )}
                              </div>
                            );
                          }

                          // Theory question
                          const isRevealed = revealedTheory[itemKey];
                          return (
                            <div
                              key={qIdx}
                              className="rounded-2xl border border-border bg-card p-5 space-y-3 shadow-2xs"
                            >
                              <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
                                <span>Theory &amp; Essay Drill #{qIdx + 1}</span>
                                {item.slide_citations && item.slide_citations.length > 0 ? (
                                  <span className="text-[10px] font-mono uppercase text-emerald-600 dark:text-emerald-400">
                                    Cites Slides: {item.slide_citations.join(', ')}
                                  </span>
                                ) : null}
                              </div>

                              <div className="text-xs leading-relaxed text-foreground prose prose-sm dark:prose-invert max-w-none">
                                <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                                  {item.question}
                                </ReactMarkdown>
                              </div>

                              <div className="pt-2 border-t border-border/50 flex items-center justify-between">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    setRevealedTheory((prev) => ({ ...prev, [itemKey]: !isRevealed }))
                                  }
                                  className="h-7 text-xs text-muted-foreground hover:text-foreground"
                                >
                                  {isRevealed ? 'Hide Model Answer' : 'Reveal Model Answer & Rubric'}
                                </Button>
                              </div>

                              {isRevealed && (
                                <div className="bg-muted/30 p-3.5 rounded-xl border border-border/60 text-xs text-foreground space-y-2 animate-in fade-in">
                                  <span className="font-bold text-primary">Model Solution &amp; Key Points:</span>
                                  <div className="prose prose-sm dark:prose-invert max-w-none leading-relaxed text-xs">
                                    <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                                      {item.correct_answer}
                                    </ReactMarkdown>
                                  </div>
                                  {item.explanation && (
                                    <p className="text-muted-foreground pt-1 border-t border-border/40 text-[11px]">
                                      <strong>Marking Tip: </strong>
                                      {item.explanation}
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* Empty State: No pack created yet for this course */
        <div className="rounded-3xl border border-dashed border-border bg-card/50 p-12 text-center space-y-4">
          <Target className="w-12 h-12 text-[#D89A06] mx-auto opacity-75" />
          <div className="max-w-md mx-auto space-y-1.5">
            <h3 className="text-base font-bold text-foreground">No Exam Focus Packs for this Course Yet</h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Enter or upload the lecturer&apos;s exam concentration topics. The AI will scan all your uploaded slide decks and past questions, match high-yield sources, and save them permanently to your account.
            </p>
          </div>
          <Button
            onClick={() => setIsBuilderOpen(true)}
            className="h-9 px-5 text-xs font-semibold gap-1.5 bg-[#00004E] text-white hover:bg-[#00004E]/90 cursor-pointer border border-[#D89A06]/50 shadow-xs"
          >
            <Plus size={14} className="text-[#D89A06]" />
            <span>Create Exam Focus Pack</span>
          </Button>
        </div>
      )}

      {/* Integrated Exam Focus Builder Modal */}
      <ExamFocusDialog
        open={isBuilderOpen}
        onOpenChange={(open) => {
          setIsBuilderOpen(open);
          if (!open && selectedCourseId) {
            void loadCoursePacks(selectedCourseId);
          }
        }}
        courses={courses}
        initialCourseId={selectedCourseId}
      />
    </div>
  );
}
