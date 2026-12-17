'use client';

import React, { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

// Module-level boot flag: runs on cold web/PWA launch and full browser refresh,
// stays true across client-side Next.js <Link> route transitions.
let hasBootedInWindow = false;

const PREP_STEPS = [
  'Course library',
  'Study tools',
  'Local workspace',
] as const;

/**
 * UniStudy web/PWA boot splash (cold load/full refresh only).
 * Human-crafted, brand-true, calm: clear hierarchy, restrained motion,
 * real loading feedback, and strong light/dark contrast.
 */
export function AppSplashScreen() {
  const [phase, setPhase] = useState<'active' | 'exiting' | 'done'>(() =>
    hasBootedInWindow ? 'done' : 'active'
  );
  const [stepIdx, setStepIdx] = useState(0);
  const [progress, setProgress] = useState(10);

  useEffect(() => {
    if (phase === 'done') return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      setStepIdx(PREP_STEPS.length - 1);
      setProgress(100);
      const exitTimer = window.setTimeout(() => setPhase('exiting'), 80);
      const doneTimer = window.setTimeout(() => {
        hasBootedInWindow = true;
        setPhase('done');
      }, 140);
      return () => {
        window.clearTimeout(exitTimer);
        window.clearTimeout(doneTimer);
      };
    }

    // Calm, believable preparation states (no flashy gimmicks).
    const t1 = window.setTimeout(() => {
      setStepIdx(1);
      setProgress(52);
    }, 280);
    const t2 = window.setTimeout(() => {
      setStepIdx(2);
      setProgress(84);
    }, 620);
    const t3 = window.setTimeout(() => setProgress(100), 920);
    const exitTimer = window.setTimeout(() => setPhase('exiting'), 1120);
    const doneTimer = window.setTimeout(() => {
      hasBootedInWindow = true;
      setPhase('done');
    }, 1380);

    // Kick progress after first paint so the bar visibly fills.
    const kick = window.requestAnimationFrame(() => setProgress(22));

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

  const statusLabel = stepIdx >= 2 ? 'Workspace ready' : 'Opening your workspace';
  const statusDetail =
    stepIdx >= 2
      ? 'Your study space is ready.'
      : stepIdx >= 1
        ? 'Loading study tools and saved content.'
        : 'Loading your courses and materials.';

  return (
    <div
      id="unistudy-app-splash"
      role="status"
      aria-label="UniStudy is loading"
      aria-live="polite"
      aria-busy={phase === 'active'}
      className={cn(
        'fixed inset-0 z-[9999] overflow-hidden select-none',
        'bg-[#FFFFFF] text-[#00004E] dark:bg-[#040416] dark:text-[#FFFFFF]',
        'transition-opacity duration-300 ease-out',
        phase === 'exiting' ? 'opacity-0 pointer-events-none' : 'opacity-100 pointer-events-auto'
      )}
    >
      {/* Quiet paper/canvas texture substitute: simple structure, no visual noise */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-x-0 top-0 h-px bg-[#00004E]/10 dark:bg-white/10" />
        <div className="absolute inset-y-0 left-0 w-px bg-[#00004E]/10 dark:bg-white/10" />
        <div className="absolute inset-y-0 right-0 w-px bg-[#00004E]/10 dark:bg-white/10" />
        <div className="absolute inset-x-0 bottom-0 h-px bg-[#00004E]/10 dark:bg-white/10" />
        <div className="absolute left-6 top-6 h-4 w-4 border-l border-t border-[#00004E]/20 dark:border-white/20 sm:left-8 sm:top-8" />
        <div className="absolute right-6 top-6 h-4 w-4 border-r border-t border-[#00004E]/20 dark:border-white/20 sm:right-8 sm:top-8" />
        <div className="absolute bottom-6 left-6 h-4 w-4 border-b border-l border-[#00004E]/20 dark:border-white/20 sm:bottom-8 sm:left-8" />
        <div className="absolute bottom-6 right-6 h-4 w-4 border-b border-r border-[#00004E]/20 dark:border-white/20 sm:bottom-8 sm:right-8" />
      </div>

      <div className="relative mx-auto flex min-h-full w-full max-w-5xl flex-col px-6 py-6 sm:px-10 sm:py-8">
        {/* Top bar: product identity + local context */}
        <header className="flex items-center justify-between gap-4 border-b border-[#00004E]/10 pb-4 dark:border-white/10">
          <div className="flex items-center gap-3">
            <span
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#00004E] text-[#D89A06] ring-1 ring-[#D89A06]/30 dark:bg-[#00004E] dark:ring-[#D89A06]/40"
              aria-hidden="true"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
                <path d="M12 3 20 6.5 12 10 4 6.5 12 3Z" fill="currentColor" />
                <path d="M7 8.2V10c0 1.8 2.2 3.2 5 3.2s5-1.4 5-3.2V8.2" stroke="currentColor" strokeWidth="1.2" />
                <path d="M7.2 14.2v4.3c0 1.7 2.1 3 4.8 3s4.8-1.3 4.8-3v-4.3" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" />
                <path d="M5.8 18.2c1.8-1 3.9-1 6.2 0 2.3-1 4.4-1 6.2 0" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
              </svg>
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#00004E]/70 dark:text-white/65">
                UniStudy
              </p>
              <p className="text-[11px] tracking-[0.04em] text-[#00004E]/55 dark:text-white/50">
                Academic study workspace
              </p>
            </div>
          </div>

          <p className="hidden text-[11px] font-medium tracking-[0.14em] text-[#00004E]/55 dark:text-white/50 sm:block">
            UPSA
          </p>
        </header>

        {/* Center: brand mark + name + loading feedback */}
        <main className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-md text-center">
            <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-[28px] border border-[#00004E]/12 bg-white shadow-sm dark:border-[#D89A06]/25 dark:bg-[#0A0A28] sm:h-28 sm:w-28">
              <svg viewBox="0 0 128 128" className="h-14 w-14 sm:h-16 sm:w-16" fill="none" aria-hidden="true">
                <path d="M64 28 L96 42 L64 56 L32 42 Z" fill="#D89A06" />
                <path d="M44 47 L44 58 C44 64.5 52.5 70 64 70 C75.5 70 84 64.5 84 58 L84 47" stroke="#D89A06" strokeWidth="2.6" strokeLinecap="round" />
                <path d="M91 44.5 L91 60" stroke="#D89A06" strokeWidth="2.2" strokeLinecap="round" />
                <circle cx="91" cy="62.5" r="2.4" fill="#D89A06" />
                <path d="M47 65 L47 88 C47 97 54.5 103 64 103 C73.5 103 81 97 81 88 L81 65" stroke="#00004E" strokeWidth="6" strokeLinecap="round" className="dark:stroke-white" />
                <path d="M39 95 C47.5 90.5 56.5 90.5 64 95 C71.5 90.5 80.5 90.5 89 95" stroke="#D89A06" strokeWidth="2.8" strokeLinecap="round" />
                <path d="M39 95 L39 101.5 C47.5 97 56.5 97 64 101.5 C71.5 97 80.5 97 89 101.5 L89 95" stroke="#D89A06" strokeWidth="2.4" strokeLinecap="round" />
                <path d="M64 95 L64 101.5" stroke="#D89A06" strokeWidth="2" strokeLinecap="round" />
                <path d="M64 74 L59.5 83 L64 89 L68.5 83 Z" fill="#D89A06" />
              </svg>
            </div>

            <div className="mt-7">
              <p className="text-[11px] font-semibold uppercase tracking-[0.26em] text-[#D89A06]">
                University of Professional Studies
              </p>
              <h1 className="mt-3 text-4xl font-semibold tracking-[-0.03em] text-[#00004E] dark:text-white sm:text-5xl">
                UniStudy
                <span className="ml-2 inline-flex align-middle rounded-md bg-[#D89A06] px-2 py-1 text-[0.34em] font-extrabold tracking-[0.06em] text-[#00004E]">
                  AI
                </span>
              </h1>
              <p className="mt-3 text-sm text-[#00004E]/68 dark:text-white/68">
                Your lectures, notes, and practice materials in one place.
              </p>
            </div>

            <div className="mx-auto mt-10 w-full max-w-sm text-left">
              <div className="mb-2 flex items-center justify-between gap-4 text-[11px] font-medium text-[#00004E]/72 dark:text-white/70">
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
                <span className="tabular-nums text-[#00004E]/55 dark:text-white/55">{progress}%</span>
              </div>

              <div
                className="h-1.5 w-full overflow-hidden rounded-full bg-[#00004E]/10 dark:bg-white/12"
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

              <p className="mt-3 text-[12px] leading-relaxed text-[#00004E]/60 dark:text-white/58">
                {statusDetail}
              </p>

              <div className="mt-5 flex flex-wrap gap-x-4 gap-y-2 text-[11px] text-[#00004E]/58 dark:text-white/56">
                {PREP_STEPS.map((label, idx) => {
                  const isReady = stepIdx >= idx;
                  return (
                    <div key={label} className="flex items-center gap-2">
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full transition-colors duration-200',
                          isReady ? 'bg-[#D89A06]' : 'bg-[#00004E]/20 dark:bg-white/20'
                        )}
                        aria-hidden="true"
                      />
                      <span className={cn(isReady ? 'text-[#00004E]/80 dark:text-white/78' : undefined)}>
                        {label}
                      </span>
                      <span className="sr-only">{isReady ? 'ready' : 'pending'}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </main>

        <footer className="flex items-center justify-between gap-4 border-t border-[#00004E]/10 pt-4 text-[11px] text-[#00004E]/52 dark:border-white/10 dark:text-white/50">
          <span>Study calmly. Learn clearly.</span>
          <span className="tabular-nums">2026</span>
        </footer>
      </div>
    </div>
  );
}

