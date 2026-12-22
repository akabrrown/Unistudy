'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { getToursForRole, type TourConfig, type TourStepConfig } from '@/lib/onboarding/config';
import {
  BookOpen, BrainCircuit, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, CircleHelp, Compass,
  Loader2, MapPinned, PlayCircle, Rocket, SkipForward, Sparkles, Upload, X, CheckCircle, Circle,
} from 'lucide-react';

type ProgressState = {
  welcomeCompletedAt: string | null;
  welcomeDismissedAt: string | null;
  checklistDismissedAt: string | null;
  tours: Record<string, any>;
  checklist: Record<string, any>;
  lastTutorialKey: string | null;
  updatedAt: string | null;
};

type ChecklistItem = { item_key: string; title: string; description: string; href: string; role: string; sort_order: number };
type HelpArticle = { id: string; slug: string; category: string; title: string; body: string; role: string; sort_order: number };

type Ctx = {
  openWelcome: () => void;
  startTour: (key?: string) => void;
  resumeTour: () => void;
  openChecklist: () => void;
  closeChecklist: () => void;
  checklistOpen: boolean;
  progress: ProgressState;
  refresh: () => Promise<void>;
  role: 'student' | 'admin';
};

const OnboardingCtx = createContext<Ctx | null>(null);
export function useOnboarding() {
  const ctx = useContext(OnboardingCtx);
  if (!ctx) throw new Error('useOnboarding must be used within OnboardingProvider');
  return ctx;
}

const defaultProgress: ProgressState = {
  welcomeCompletedAt: null, welcomeDismissedAt: null, checklistDismissedAt: null,
  tours: {}, checklist: {}, lastTutorialKey: null, updatedAt: null,
};

function nowIso() { return new Date().toISOString(); }

function isVisible(el: HTMLElement) {
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

export function OnboardingProvider({
  children,
  role = 'student',
  userName,
}: {
  children: React.ReactNode;
  role?: 'student' | 'admin';
  userName?: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [progress, setProgress] = useState<ProgressState>(defaultProgress);
  const [loaded, setLoaded] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [checklistItems, setChecklistItems] = useState<ChecklistItem[]>([]);
  const [autoChecks, setAutoChecks] = useState<Record<string, boolean>>({});
  const [activeTourKey, setActiveTourKey] = useState<string | null>(null);
  const [tourStepIndex, setTourStepIndex] = useState(0);
  const [tourTargetRect, setTourTargetRect] = useState<DOMRect | null>(null);
  const [tourTargetFound, setTourTargetFound] = useState(false);
  const [pendingAdvance, setPendingAdvance] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveTimer = useRef<any>(null);
  const progressRef = useRef(progress);
  progressRef.current = progress;

  const tours = useMemo(() => getToursForRole(role), [role]);
  const activeTour = useMemo(() => tours.find(t => t.key === activeTourKey) || null, [tours, activeTourKey]);
  const activeStep: TourStepConfig | null = activeTour?.steps[tourStepIndex] || null;

  const persist = useCallback(async (patch: Partial<ProgressState>) => {
    setProgress(prev => {
      const next = { ...prev, ...patch, updatedAt: nowIso() };
      progressRef.current = next;
      return next;
    });
    // debounce network save
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      try {
        setSaving(true);
        await fetch('/api/onboarding/progress', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
      } catch { /* local state still updated */ }
      finally { setSaving(false); }
    }, 250);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [pRes, cRes, sRes] = await Promise.all([
        fetch('/api/onboarding/progress', { cache: 'no-store' }),
        fetch('/api/help/content', { cache: 'no-store' }),
        fetch('/api/onboarding/status', { cache: 'no-store' }),
      ]);
      if (pRes.ok) {
        const json = await pRes.json();
        if (json?.progress) {
          setProgress({ ...defaultProgress, ...json.progress });
          progressRef.current = { ...defaultProgress, ...json.progress };
        }
      }
      if (cRes.ok) {
        const json = await cRes.json();
        setChecklistItems(Array.isArray(json?.checklist) ? json.checklist : []);
      }
      if (sRes.ok) {
        const json = await sRes.json();
        setAutoChecks(json?.checks || {});
      }
    } catch {}
    finally { setLoaded(true); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  // First-login welcome trigger: ?welcome=1 or never completed/dismissed
  useEffect(() => {
    if (!loaded) return;
    const forceWelcome = searchParams.get('welcome') === '1';
    const seen = !!progress.welcomeCompletedAt || !!progress.welcomeDismissedAt;
    if ((forceWelcome || (!seen && pathname.startsWith('/dashboard'))) && !activeTourKey) {
      setWelcomeOpen(true);
      if (forceWelcome) {
        // clean URL without losing route
        router.replace(pathname);
      }
    }
  }, [loaded, progress.welcomeCompletedAt, progress.welcomeDismissedAt, searchParams, pathname, router, activeTourKey]);

  // Position spotlight target
  const updateTargetRect = useCallback(() => {
    if (!activeStep?.selector) { setTourTargetRect(null); setTourTargetFound(true); return; }
    const el = Array.from(document.querySelectorAll(activeStep.selector)).find((n): n is HTMLElement => n instanceof HTMLElement && isVisible(n));
    if (!el) { setTourTargetRect(null); setTourTargetFound(false); return; }
    const r = el.getBoundingClientRect();
    setTourTargetRect(r);
    setTourTargetFound(true);
  }, [activeStep?.selector]);

  useEffect(() => {
    if (!activeTour || !activeStep) return;
    let cancelled = false;
    const run = async () => {
      // Navigate to step route if needed
      if (activeStep.href && pathname !== activeStep.href.split('?')[0]) {
        router.push(activeStep.href);
        setPendingAdvance(true);
        return;
      }
      setPendingAdvance(false);
      // wait for element
      const started = Date.now();
      const timeoutMs = 1800;
      const tick = () => {
        if (cancelled) return;
        const selector = activeStep.selector;
        if (!selector) { setTourTargetRect(null); setTourTargetFound(true); return; }
        const el = Array.from(document.querySelectorAll(selector)).find((n): n is HTMLElement => n instanceof HTMLElement && isVisible(n));
        if (el) {
          el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
          setTimeout(() => { if (!cancelled) updateTargetRect(); }, 180);
          updateTargetRect();
          return;
        }
        if (Date.now() - started < timeoutMs) { requestAnimationFrame(tick); }
        else { setTourTargetRect(null); setTourTargetFound(false); }
      };
      // allow render
      setTimeout(tick, 120);
    };
    void run();
    return () => { cancelled = true; };
  }, [activeTour, activeStep, pathname, router, updateTargetRect]);

  useEffect(() => {
    if (!activeTour) return;
    const onResize = () => updateTargetRect();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => { window.removeEventListener('resize', onResize); window.removeEventListener('scroll', onResize, true); };
  }, [activeTour, updateTargetRect]);

  // After route change for pending step
  useEffect(() => {
    if (!pendingAdvance || !activeStep) return;
    if (pathname === activeStep.href.split('?')[0]) {
      const t = setTimeout(() => { setPendingAdvance(false); updateTargetRect(); }, 200);
      return () => clearTimeout(t);
    }
  }, [pendingAdvance, activeStep, pathname, updateTargetRect]);

  const markTour = useCallback(async (tourKey: string, patch: Record<string, any>) => {
    const toursState = { ...(progressRef.current.tours || {}) };
    toursState[tourKey] = { ...(toursState[tourKey] || {}), ...patch, updatedAt: nowIso() };
    await persist({ tours: toursState, lastTutorialKey: tourKey });
  }, [persist]);

  const startTour = useCallback((key?: string) => {
    const tour = (key ? tours.find(t => t.key === key) : tours[0]) || tours[0];
    if (!tour) return;
    setWelcomeOpen(false);
    setChecklistOpen(false);
    setActiveTourKey(tour.key);
    setTourStepIndex(0);
    void markTour(tour.key, { startedAt: nowIso(), completedAt: null, dismissedAt: null, lastStepIndex: 0 });
  }, [tours, markTour]);

  const resumeTour = useCallback(() => {
    // find incomplete started tour
    for (const t of tours) {
      const st = (progress.tours || {})[t.key];
      if (st?.startedAt && !st?.completedAt && !st?.dismissedAt) {
        setActiveTourKey(t.key);
        setTourStepIndex(Math.min(Number(st.lastStepIndex || 0), t.steps.length - 1));
        return;
      }
    }
    startTour(tours[0]?.key);
  }, [tours, progress.tours, startTour]);

  const closeTour = useCallback(async (completed: boolean) => {
    if (!activeTour) return;
    await markTour(activeTour.key, completed ? { completedAt: nowIso(), lastStepIndex: tourStepIndex } : { dismissedAt: nowIso(), lastStepIndex: tourStepIndex });
    setActiveTourKey(null);
    setTourStepIndex(0);
    setTourTargetRect(null);
  }, [activeTour, markTour, tourStepIndex]);

  const nextStep = useCallback(async () => {
    if (!activeTour) return;
    if (tourStepIndex >= activeTour.steps.length - 1) { await closeTour(true); return; }
    const next = tourStepIndex + 1;
    setTourStepIndex(next);
    await markTour(activeTour.key, { lastStepIndex: next });
  }, [activeTour, tourStepIndex, closeTour, markTour]);

  const prevStep = useCallback(async () => {
    if (!activeTour) return;
    const prev = Math.max(0, tourStepIndex - 1);
    setTourStepIndex(prev);
    await markTour(activeTour.key, { lastStepIndex: prev });
  }, [activeTour, tourStepIndex, markTour]);

  const completeWelcome = useCallback(async (start: boolean) => {
    await persist({ welcomeCompletedAt: nowIso(), welcomeDismissedAt: null });
    setWelcomeOpen(false);
    if (start) startTour(tours[0]?.key);
    else setChecklistOpen(true);
  }, [persist, startTour, tours]);

  const dismissWelcome = useCallback(async () => {
    await persist({ welcomeDismissedAt: nowIso() });
    setWelcomeOpen(false);
    setChecklistOpen(true);
  }, [persist]);

  const setChecklistDone = useCallback(async (itemKey: string, done: boolean) => {
    const checklist = { ...(progressRef.current.checklist || {}), [itemKey]: { done, completedAt: done ? nowIso() : null } };
    await persist({ checklist });
  }, [persist]);

  const checklistRows = useMemo(() => {
    return checklistItems.map(item => {
      const manual = (progress.checklist || {})[item.item_key];
      const done = Boolean(autoChecks[item.item_key] || manual?.done);
      const source: 'auto' | 'manual' | 'pending' = autoChecks[item.item_key] ? 'auto' : (manual?.done ? 'manual' : 'pending');
      return { ...item, done, source };
    });
  }, [checklistItems, progress.checklist, autoChecks]);
  const checklistDoneCount = checklistRows.filter(r => r.done).length;
  const checklistPct = checklistRows.length ? Math.round((checklistDoneCount / checklistRows.length) * 100) : 0;

  const ctxValue: Ctx = {
    openWelcome: () => setWelcomeOpen(true),
    startTour,
    resumeTour,
    openChecklist: () => setChecklistOpen(true),
    closeChecklist: () => setChecklistOpen(false),
    checklistOpen,
    progress,
    refresh,
    role,
  };

  // Spotlight geometry
  const spotlight = useMemo(() => {
    if (!tourTargetRect) return null;
    const pad = 8;
    return {
      left: Math.max(8, tourTargetRect.left - pad),
      top: Math.max(8, tourTargetRect.top - pad),
      width: tourTargetRect.width + pad * 2,
      height: tourTargetRect.height + pad * 2,
    };
  }, [tourTargetRect]);

  const tooltipStyle = useMemo(() => {
    if (!spotlight) return { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' } as React.CSSProperties;
    const margin = 12;
    const width = 360;
    const estHeight = 220;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    let top = spotlight.top + spotlight.height + margin;
    let left = spotlight.left;
    const placement = activeStep?.placement || 'bottom';
    if (placement === 'top') top = spotlight.top - estHeight - margin;
    if (placement === 'right') { left = spotlight.left + spotlight.width + margin; top = spotlight.top; }
    if (placement === 'left') { left = spotlight.left - width - margin; top = spotlight.top; }
    if (left + width > vw - 12) left = vw - width - 12;
    if (left < 12) left = 12;
    if (top + estHeight > vh - 12) top = Math.max(12, vh - estHeight - 12);
    if (top < 12) top = 12;
    return { top, left, width: Math.min(width, vw - 24) } as React.CSSProperties;
  }, [spotlight, activeStep?.placement]);

  return (
    <OnboardingCtx.Provider value={ctxValue}>
      {children}

      {/* Welcome modal */}
      <Dialog open={welcomeOpen} onOpenChange={(v) => { if (!v) void dismissWelcome(); else setWelcomeOpen(v); }}>
        <DialogContent showCloseButton={false} className="sm:max-w-xl p-0 overflow-hidden border-border/80">
          <div className="bg-[#00004E] text-white px-6 py-6">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#D89A06]">Welcome to UniStudy</p>
                <DialogTitle className="text-2xl font-normal tracking-tight text-white">
                  {userName ? `Hi ${userName.split(' ')[0]}, let?s get you set up` : 'Let?s get you set up'}
                </DialogTitle>
                <DialogDescription className="text-white/75 text-sm leading-relaxed">
                  UniStudy helps you organize lecture slides, study with an AI tutor grounded in your materials, practice past papers, and plan your semester.
                </DialogDescription>
              </div>
              <div className="h-11 w-11 rounded-xl bg-white/10 border border-white/10 flex items-center justify-center shrink-0">
                <Rocket className="w-5 h-5 text-[#D89A06]" />
              </div>
            </div>
          </div>
          <div className="p-6 space-y-5">
            <div className="grid sm:grid-cols-2 gap-3">
              {[
                { icon: Upload, title: 'Upload slides', text: 'Keep course materials in one place.' },
                { icon: BrainCircuit, title: 'Study with AI tutor', text: 'Ask questions grounded in your slides.' },
                { icon: BookOpen, title: 'Practice past papers', text: 'Prepare with real exam-style questions.' },
                { icon: CalendarDays, title: 'Plan your semester', text: 'Track exams and study sessions.' },
              ].map((item) => (
                <div key={item.title} className="rounded-xl border border-border/70 bg-muted/20 p-3 flex gap-3">
                  <div className="h-9 w-9 rounded-lg bg-[#FEF8E7] dark:bg-[#D89A06]/15 border border-[#D89A06]/25 flex items-center justify-center shrink-0">
                    <item.icon className="w-4 h-4 text-[#00004E] dark:text-[#D89A06]" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-foreground">{item.title}</div>
                    <div className="text-xs text-muted-foreground leading-relaxed">{item.text}</div>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3">
              <button type="button" onClick={() => void dismissWelcome()} className="text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer self-start">
                Skip for now
              </button>
              <div className="flex gap-2 justify-end">
                <Button variant="outline" onClick={() => { void persist({ welcomeCompletedAt: nowIso() }); setWelcomeOpen(false); setChecklistOpen(true); router.push('/dashboard/help'); }} className="cursor-pointer">
                  <CircleHelp className="w-4 h-4 mr-2" /> Explore Help
                </Button>
                <Button onClick={() => void completeWelcome(true)} className="bg-[#00004E] hover:bg-[#000038] text-white dark:bg-[#D89A06] dark:text-[#00004E] dark:hover:bg-[#C28905] cursor-pointer">
                  <PlayCircle className="w-4 h-4 mr-2" /> Start tour
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Guided tour overlay */}
      {activeTour && activeStep && (
        <div className="fixed inset-0 z-[100] pointer-events-none" aria-live="polite">
          {/* overlay */}
          <div className="absolute inset-0 pointer-events-auto">
            {spotlight ? (
              <>
                <div className="absolute inset-0 bg-[#000018]/55" style={{
                  WebkitMaskImage: `linear-gradient(#000,#000), linear-gradient(#000,#000)`,
                  WebkitMaskComposite: 'xor' as any,
                  maskImage: `linear-gradient(#000,#000), linear-gradient(#000,#000)`,
                  maskComposite: 'exclude',
                  WebkitMaskPosition: `0 0, ${spotlight.left}px ${spotlight.top}px`,
                  maskPosition: `0 0, ${spotlight.left}px ${spotlight.top}px`,
                  WebkitMaskSize: `100% 100%, ${spotlight.width}px ${spotlight.height}px`,
                  maskSize: `100% 100%, ${spotlight.width}px ${spotlight.height}px`,
                  WebkitMaskRepeat: 'no-repeat',
                  maskRepeat: 'no-repeat',
                }} />
                <div className="absolute rounded-xl border-2 border-[#D89A06] shadow-[0_0_0_4px_rgba(216,154,6,0.18)] transition-all duration-200" style={{ left: spotlight.left, top: spotlight.top, width: spotlight.width, height: spotlight.height }} />
              </>
            ) : (
              <div className="absolute inset-0 bg-[#000018]/45" />
            )}
          </div>

          {/* tooltip */}
          <div className="absolute pointer-events-auto" style={tooltipStyle}>
            <div className="rounded-2xl border border-border/80 bg-card shadow-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-border/60 bg-[#00004E] text-white">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-semibold text-[#D89A06]">{activeTour.title}</p>
                    <h3 className="text-sm font-semibold mt-0.5">{activeStep.title}</h3>
                  </div>
                  <button type="button" onClick={() => void closeTour(false)} className="h-8 w-8 rounded-lg hover:bg-white/10 inline-flex items-center justify-center cursor-pointer" aria-label="Close tour">
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <div className="h-1.5 flex-1 rounded-full bg-white/15 overflow-hidden">
                    <div className="h-full bg-[#D89A06] rounded-full" style={{ width: `${((tourStepIndex + 1) / activeTour.steps.length) * 100}%` }} />
                  </div>
                  <span className="text-[10px] font-mono text-white/70 tabular-nums">{tourStepIndex + 1}/{activeTour.steps.length}</span>
                </div>
              </div>
              <div className="p-4 space-y-3">
                <p className="text-sm text-muted-foreground leading-relaxed">{activeStep.description}</p>
                {!tourTargetFound && activeStep.selector && (
                  <p className="text-[11px] text-[#D89A06] bg-[#FEF8E7] dark:bg-[#D89A06]/10 border border-[#D89A06]/20 rounded-lg px-2.5 py-2">
                    This element isn?t visible on this screen size or right now. You can continue the tour or open the related page.
                  </p>
                )}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button type="button" onClick={() => void closeTour(false)} className="text-xs text-muted-foreground hover:text-foreground cursor-pointer">Skip tour</button>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => void prevStep()} disabled={tourStepIndex === 0} className="cursor-pointer">
                      <ChevronLeft className="w-3.5 h-3.5 mr-1" /> Back
                    </Button>
                    {activeStep.href && pathname !== activeStep.href.split('?')[0] && (
                      <Button type="button" variant="outline" size="sm" onClick={() => router.push(activeStep.href)} className="cursor-pointer">
                        Open page
                      </Button>
                    )}
                    <Button type="button" size="sm" onClick={() => void nextStep()} className="bg-[#00004E] hover:bg-[#000038] text-white dark:bg-[#D89A06] dark:text-[#00004E] cursor-pointer">
                      {tourStepIndex === activeTour.steps.length - 1 ? 'Finish' : 'Next'}
                      {tourStepIndex === activeTour.steps.length - 1 ? <CheckCircle2 className="w-3.5 h-3.5 ml-1" /> : <ChevronRight className="w-3.5 h-3.5 ml-1" />}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Checklist launcher + panel */}
      {loaded && !activeTour && !welcomeOpen && (
        <>
          <button
            type="button"
            onClick={() => setChecklistOpen(v => !v)}
            className="fixed bottom-24 md:bottom-6 right-4 z-40 h-11 px-3 rounded-xl border border-[#D89A06]/40 bg-card/95 backdrop-blur shadow-lg text-xs font-semibold text-foreground hover:border-[#D89A06] inline-flex items-center gap-2 cursor-pointer"
            aria-label="Open getting started checklist"
            data-tour="checklist-launcher"
          >
            <Compass className="w-4 h-4 text-[#D89A06]" />
            <span className="hidden sm:inline">Getting started</span>
            <span className="font-mono text-[10px] text-muted-foreground tabular-nums">{checklistDoneCount}/{checklistRows.length || 0}</span>
          </button>

          {checklistOpen && (
            <div className="fixed bottom-40 md:bottom-20 right-4 z-40 w-[min(24rem,calc(100vw-2rem))] rounded-2xl border border-border/80 bg-card shadow-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-border/60 bg-muted/20 flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] uppercase tracking-wider font-semibold text-[#D89A06]">Getting started</p>
                  <h3 className="text-sm font-semibold text-foreground">Set up your study workspace</h3>
                  <p className="text-[11px] text-muted-foreground mt-0.5">{checklistDoneCount} of {checklistRows.length} completed</p>
                </div>
                <button type="button" onClick={() => setChecklistOpen(false)} className="h-8 w-8 rounded-lg hover:bg-muted inline-flex items-center justify-center cursor-pointer" aria-label="Close checklist">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-3">
                <Progress value={checklistPct} className="h-1.5" />
                <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-1">
                  {checklistRows.map((item) => (
                    <div key={item.item_key} className={cn('rounded-xl border p-3', item.done ? 'border-emerald-500/20 bg-emerald-500/[0.04]' : 'border-border/70 bg-background')}>
                      <div className="flex items-start gap-2.5">
                        <button type="button" onClick={() => void setChecklistDone(item.item_key, !item.done)} className="mt-0.5 cursor-pointer" aria-label={item.done ? `Mark ${item.title} incomplete` : `Mark ${item.title} complete`}>
                          {item.done ? <CheckCircle className="w-4 h-4 text-emerald-600" /> : <Circle className="w-4 h-4 text-muted-foreground" />}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className={cn('text-xs font-semibold', item.done ? 'text-muted-foreground line-through' : 'text-foreground')}>{item.title}</p>
                            {item.source === 'auto' && <span className="text-[9px] px-1.5 py-0.5 rounded bg-[#FEF8E7] text-[#00004E] dark:bg-[#D89A06]/15 dark:text-[#D89A06] border border-[#D89A06]/20">Auto</span>}
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">{item.description}</p>
                          <button type="button" onClick={() => { router.push(item.href); setChecklistOpen(false); }} className="mt-2 text-[11px] font-semibold text-[#00004E] dark:text-[#D89A06] hover:underline cursor-pointer">
                            Open
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  {checklistRows.length === 0 && (
                    <p className="text-xs text-muted-foreground">No checklist items available.</p>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/60">
                  <Button type="button" variant="ghost" size="sm" onClick={() => void startTour(tours[0]?.key)} className="cursor-pointer text-xs">
                    <PlayCircle className="w-3.5 h-3.5 mr-1.5" /> Replay tour
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { void persist({ checklistDismissedAt: nowIso() }); setChecklistOpen(false); }} className="cursor-pointer text-xs">
                    Dismiss
                  </Button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </OnboardingCtx.Provider>
  );
}
