'use client';

import React, { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

// Module-level boot flag: runs on cold web/PWA launch and full browser refresh,
// stays true across client-side Next.js <Link> route transitions.
let hasBootedInWindow = false;

const PREP_STEPS = [
  'COURSE LIBRARY',
  'STUDY TOOLS',
  'LOCAL VAULT',
] as const;

/**
 * Architectural Meridian Boot Sequence for UniStudy Web & PWA.
 * Fast, calm, brand-true splash shown on cold load/full refresh only.
 * Uses SVG stroke drawing + masked typography (no AI clichés).
 */
export function AppSplashScreen() {
  const [phase, setPhase] = useState<'active' | 'exiting' | 'done'>(() =>
    hasBootedInWindow ? 'done' : 'active'
  );
  const [stepIdx, setStepIdx] = useState(0);
  const [progress, setProgress] = useState(8);

  useEffect(() => {
    if (phase === 'done') return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      setStepIdx(PREP_STEPS.length - 1);
      setProgress(100);
      const exitTimer = window.setTimeout(() => setPhase('exiting'), 120);
      const doneTimer = window.setTimeout(() => {
        hasBootedInWindow = true;
        setPhase('done');
      }, 220);
      return () => {
        window.clearTimeout(exitTimer);
        window.clearTimeout(doneTimer);
      };
    }

    // Staggered preparation states + a smooth perceived-progress rail.
    const t1 = window.setTimeout(() => {
      setStepIdx(1);
      setProgress(46);
    }, 260);
    const t2 = window.setTimeout(() => {
      setStepIdx(2);
      setProgress(82);
    }, 560);
    const t3 = window.setTimeout(() => setProgress(100), 900);
    const exitTimer = window.setTimeout(() => {
      setPhase('exiting');
    }, 1080);
    const doneTimer = window.setTimeout(() => {
      hasBootedInWindow = true;
      setPhase('done');
    }, 1400);

    // Kick the bar off the initial paint so the transition is visible.
    const kick = window.requestAnimationFrame(() => setProgress(18));

    return () => {
      window.cancelAnimationFrame(kick);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, [phase]);

  if (phase === 'done') return null;

  const statusLabel =
    stepIdx >= 2 ? 'Workspace ready' : 'Preparing your workspace';

  return (
    <div
      id="unistudy-app-splash"
      role="status"
      aria-label="UniStudy is loading"
      aria-live="polite"
      aria-busy={phase === 'active'}
      className={cn(
        'fixed inset-0 z-[9999] overflow-hidden select-none flex flex-col justify-between',
        'px-5 py-5 sm:px-8 sm:py-7',
        'bg-[#F7F5EE] text-[#00004E] dark:bg-[#000034] dark:text-[#FAF9F6]',
        'transition-[opacity,transform] duration-[320ms] ease-[cubic-bezier(0.16,1,0.3,1)]',
        phase === 'exiting'
          ? 'opacity-0 scale-[1.015] pointer-events-none'
          : 'opacity-100 scale-100 pointer-events-auto'
      )}
    >
      {/* Subtle architectural drafting grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.04] dark:opacity-[0.07]"
        style={{
          backgroundImage:
            'linear-gradient(to right, currentColor 1px, transparent 1px), linear-gradient(to bottom, currentColor 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />
      {/* Soft top glow for depth (brand navy/gold only) */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-[#D89A06]/[0.06] to-transparent dark:from-[#D89A06]/[0.08]" />

      {/* Precision corner registration brackets */}
      <div className="pointer-events-none absolute inset-4 sm:inset-6">
        <span className="absolute top-0 left-0 h-3.5 w-3.5 border-l border-t border-[#00004E]/25 dark:border-white/25" />
        <span className="absolute top-0 right-0 h-3.5 w-3.5 border-r border-t border-[#00004E]/25 dark:border-white/25" />
        <span className="absolute bottom-0 left-0 h-3.5 w-3.5 border-b border-l border-[#00004E]/25 dark:border-white/25" />
        <span className="absolute bottom-0 right-0 h-3.5 w-3.5 border-b border-r border-[#00004E]/25 dark:border-white/25" />
      </div>

      {/* Top specification header */}
      <header className="relative z-10 mx-auto flex w-full max-w-5xl items-center justify-between gap-4 border-b border-[#00004E]/12 pb-3 text-[10px] font-mono uppercase tracking-[0.22em] text-[#00004E]/65 dark:border-white/12 dark:text-white/60 sm:text-[11px]">
        <span className="flex items-center gap-2">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#D89A06]" aria-hidden="true" />
          UNISTUDY WORKSPACE
        </span>
        <span className="tabular-nums">ACCRA · GHANA</span>
      </header>

      {/* Center stage: meridian seal + editorial wordmark */}
      <main className="relative z-10 mx-auto my-auto flex w-full max-w-3xl flex-col items-center justify-center py-8 text-center">
        <div className="relative flex h-40 w-40 items-center justify-center sm:h-48 sm:w-48">
          {/* Outer rotating vernier dial */}
          <svg
            viewBox="0 0 180 180"
            className="absolute inset-0 h-full w-full animate-[unistudyDialSweep_0.9s_cubic-bezier(0.16,1,0.3,1)_forwards]"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="90"
              cy="90"
              r="82"
              stroke="currentColor"
              strokeOpacity="0.16"
              strokeWidth="1"
              strokeDasharray="1.5 5.65"
            />
            <line x1="90" y1="2" x2="90" y2="12" stroke="#D89A06" strokeWidth="1.25" />
            <line x1="90" y1="168" x2="90" y2="178" stroke="#D89A06" strokeWidth="1.25" />
            <line x1="2" y1="90" x2="12" y2="90" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" />
            <line x1="168" y1="90" x2="178" y2="90" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" />
          </svg>

          {/* Animated gold meridian ring */}
          <svg
            viewBox="0 0 180 180"
            className="absolute inset-0 h-full w-full -rotate-90"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="90" cy="90" r="66" stroke="currentColor" strokeOpacity="0.09" strokeWidth="1" />
            <circle
              cx="90"
              cy="90"
              r="66"
              stroke="#D89A06"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeDasharray="415"
              style={{ ['--stroke-len' as string]: 415 }}
              className="animate-[unistudyStrokeDraw_0.95s_cubic-bezier(0.22,1,0.36,1)_forwards]"
            />
          </svg>

          {/* Geometric seal core */}
          <div className="relative flex h-24 w-24 items-center justify-center rounded-full border border-[#00004E]/15 bg-white shadow-sm dark:border-white/15 dark:bg-[#07073E]">
            <svg viewBox="0 0 100 100" className="h-14 w-14" fill="none" aria-hidden="true">
              <polygon
                points="50,12 88,28 50,44 12,28"
                stroke="#D89A06"
                strokeWidth="2.4"
                strokeLinejoin="round"
                fill="#D89A06"
                fillOpacity="0.18"
                strokeDasharray="180"
                style={{ ['--stroke-len' as string]: 180 }}
                className="animate-[unistudyStrokeDraw_0.65s_ease-out_forwards]"
              />
              <path
                d="M 27,43 L 27,66 C 27,79 37,87 50,87 C 63,87 73,79 73,66 L 73,43"
                stroke="currentColor"
                strokeWidth="7.5"
                strokeLinecap="square"
                strokeDasharray="150"
                style={{ ['--stroke-len' as string]: 150 }}
                className="animate-[unistudyStrokeDraw_0.75s_cubic-bezier(0.22,1,0.36,1)_0.12s_both] text-[#00004E] dark:text-white"
              />
              <polygon
                points="50,48 44,59 50,70 56,59"
                fill="#D89A06"
                className="animate-[unistudyFadeSoft_0.45s_ease-out_0.35s_both]"
              />
            </svg>
          </div>
        </div>

        {/* Masked editorial wordmark reveal */}
        <div className="mt-6 flex flex-col items-center">
          <div className="overflow-hidden">
            <h1 className="animate-[unistudyMaskRise_0.6s_cubic-bezier(0.16,1,0.3,1)_0.12s_both] text-3xl font-black leading-none tracking-[-0.04em] text-[#00004E] dark:text-white sm:text-4xl">
              UNISTUDY
            </h1>
          </div>

          <div className="relative my-3 h-px w-52 overflow-hidden bg-[#00004E]/15 dark:bg-white/15 sm:w-64">
            <div className="absolute inset-0 origin-center animate-[unistudyRuleExpand_0.75s_cubic-bezier(0.16,1,0.3,1)_0.22s_both] bg-[#D89A06]" />
          </div>

          <div className="overflow-hidden">
            <p className="animate-[unistudyMaskRise_0.55s_cubic-bezier(0.16,1,0.3,1)_0.28s_both] font-mono text-[10px] uppercase tracking-[0.24em] text-[#00004E]/70 dark:text-white/65 sm:text-[11px]">
              University of Professional Studies
            </p>
          </div>
        </div>

        {/* Preparation status + progress rail */}
        <div className="mt-8 w-full max-w-sm">
          <div className="mb-2 flex items-center justify-between gap-3 font-mono text-[10px] uppercase tracking-[0.16em] text-[#00004E]/65 dark:text-white/60">
            <span className="flex items-center gap-2">
              <span
                className={cn(
                  'inline-block h-1.5 w-1.5 rounded-full bg-[#D89A06]',
                  phase === 'active' && 'animate-pulse'
                )}
                aria-hidden="true"
              />
              {statusLabel}
            </span>
            <span className="tabular-nums">{progress}%</span>
          </div>

          <div
            className="h-1.5 w-full overflow-hidden rounded-full bg-[#00004E]/10 dark:bg-white/10"
            role="progressbar"
            aria-label="Workspace loading progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
          >
            <div
              className="h-full rounded-full bg-[#D89A06] transition-[width] duration-500 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>

          <p className="mt-3 text-center font-mono text-[10px] uppercase tracking-[0.14em] text-[#00004E]/55 dark:text-white/50">
            Your notes, slides, and study tools are loading.
          </p>
        </div>

        {/* Preparation steps (real workspace areas) */}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 font-mono text-[10px] uppercase tracking-[0.16em]">
          {PREP_STEPS.map((label, idx) => {
            const isReady = stepIdx >= idx;
            return (
              <div
                key={label}
                className={cn(
                  'flex items-center gap-1.5 transition-[opacity,color] duration-300',
                  isReady ? 'text-[#00004E] opacity-100 dark:text-white' : 'text-[#00004E]/35 opacity-70 dark:text-white/35'
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-[2px] transition-colors duration-200',
                    isReady ? 'bg-[#D89A06]' : 'bg-current'
                  )}
                  aria-hidden="true"
                />
                <span>{label}</span>
                <span className="sr-only">{isReady ? 'ready' : 'pending'}</span>
              </div>
            );
          })}
        </div>
      </main>

      {/* Bottom colophon */}
      <footer className="relative z-10 mx-auto flex w-full max-w-5xl flex-col items-center justify-between gap-2 border-t border-[#00004E]/12 pt-3 text-center font-mono text-[10px] uppercase tracking-[0.16em] text-[#00004E]/55 dark:border-white/12 dark:text-white/50 sm:flex-row sm:text-left">
        <span>Lecture Decks · Past Papers · Graph Studio</span>
        <span className="tabular-nums">Edition 2026</span>
      </footer>
    </div>
  );
}
