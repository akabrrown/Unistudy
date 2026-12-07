'use client';

import React, { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

// Module-level boot flag: runs on cold web/PWA launch and full browser refresh,
// stays true across client-side Next.js <Link> route transitions.
let hasBootedInWindow = false;

const CALIBRATION_MODULES = [
  'SYLLABUS INDEX',
  'CAS ENGINE',
  'LOCAL VAULT',
] as const;

/**
 * Architectural Meridian Boot Sequence for UniStudy Web & PWA.
 * Zero AI clichés: uses precision Swiss drafting rules, animated SVG meridian rings
 * with stroke-dashoffset vector drawing, masked editorial typography, and aperture exit.
 */
export function AppSplashScreen() {
  const [phase, setPhase] = useState<'active' | 'exiting' | 'done'>(() =>
    hasBootedInWindow ? 'done' : 'active'
  );
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    if (phase === 'done') return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      setStepIdx(2);
      const exitTimer = window.setTimeout(() => setPhase('exiting'), 180);
      const doneTimer = window.setTimeout(() => {
        hasBootedInWindow = true;
        setPhase('done');
      }, 320);
      return () => {
        window.clearTimeout(exitTimer);
        window.clearTimeout(doneTimer);
      };
    }

    const t1 = window.setTimeout(() => setStepIdx(1), 380);
    const t2 = window.setTimeout(() => setStepIdx(2), 780);
    const exitTimer = window.setTimeout(() => {
      setPhase('exiting');
    }, 1350);
    const doneTimer = window.setTimeout(() => {
      hasBootedInWindow = true;
      setPhase('done');
    }, 1730);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, [phase]);

  if (phase === 'done') return null;

  return (
    <div
      id="unistudy-app-splash"
      aria-hidden="true"
      className={cn(
        'fixed inset-0 z-[9999] overflow-hidden select-none flex flex-col justify-between p-5 sm:p-8',
        'bg-[#F7F5EE] text-[#00004E] dark:bg-[#000034] dark:text-[#FAF9F6]',
        'transition-[opacity,transform] duration-[380ms] ease-[cubic-bezier(0.16,1,0.3,1)]',
        phase === 'exiting'
          ? 'opacity-0 scale-[1.03] pointer-events-none'
          : 'opacity-100 scale-100'
      )}
    >
      {/* Subtle Architectural Drafting Grid (1px hairline vellum) */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.045] dark:opacity-[0.07]"
        style={{
          backgroundImage:
            'linear-gradient(to right, currentColor 1px, transparent 1px), linear-gradient(to bottom, currentColor 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />

      {/* Precision Corner Registration Brackets */}
      <div className="pointer-events-none absolute inset-4 sm:inset-6">
        <span className="absolute top-0 left-0 w-3.5 h-3.5 border-t border-l border-[#00004E]/25 dark:border-white/25" />
        <span className="absolute top-0 right-0 w-3.5 h-3.5 border-t border-r border-[#00004E]/25 dark:border-white/25" />
        <span className="absolute bottom-0 left-0 w-3.5 h-3.5 border-b border-l border-[#00004E]/25 dark:border-white/25" />
        <span className="absolute bottom-0 right-0 w-3.5 h-3.5 border-b border-r border-[#00004E]/25 dark:border-white/25" />
      </div>

      {/* Top Specification Header */}
      <header className="relative z-10 w-full max-w-5xl mx-auto flex items-center justify-between border-b border-[#00004E]/12 dark:border-white/12 pb-3 text-[10px] sm:text-[11px] font-mono uppercase tracking-[0.22em] text-[#00004E]/60 dark:text-white/55">
        <span className="flex items-center gap-2">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-[#D89A06]" />
          UNISTUDY WORKSPACE
        </span>
        <span className="tabular-nums">ACCRA · GHANA</span>
      </header>

      {/* Center Stage: Drafting Meridian Compass + Editorial Crest Reveal */}
      <main className="relative z-10 flex flex-col items-center justify-center my-auto py-8">
        <div className="relative flex items-center justify-center w-44 h-44 sm:w-48 sm:h-48">
          {/* Outer Rotating Vernier Degree Dial */}
          <svg
            viewBox="0 0 180 180"
            className="absolute inset-0 w-full h-full animate-[unistudyDialSweep_0.9s_cubic-bezier(0.16,1,0.3,1)_forwards]"
            fill="none"
          >
            {/* Dashed 72-tick degree circle */}
            <circle
              cx="90"
              cy="90"
              r="82"
              stroke="currentColor"
              strokeOpacity="0.16"
              strokeWidth="1"
              strokeDasharray="1.5 5.65"
            />
            {/* Cardinal crosshairs */}
            <line x1="90" y1="2" x2="90" y2="12" stroke="#D89A06" strokeWidth="1.25" />
            <line x1="90" y1="168" x2="90" y2="178" stroke="#D89A06" strokeWidth="1.25" />
            <line x1="2" y1="90" x2="12" y2="90" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" />
            <line x1="168" y1="90" x2="178" y2="90" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" />
          </svg>

          {/* Animated Stroke-Draw Gold Meridian Ring */}
          <svg
            viewBox="0 0 180 180"
            className="absolute inset-0 w-full h-full -rotate-90"
            fill="none"
          >
            <circle
              cx="90"
              cy="90"
              r="66"
              stroke="currentColor"
              strokeOpacity="0.09"
              strokeWidth="1"
            />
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

          {/* Crisp Geometric Seal Core (Vector Colonnade & Mortarboard Diamond) */}
          <div className="relative flex items-center justify-center w-24 h-24 rounded-full bg-white dark:bg-[#07073E] border border-[#00004E]/15 dark:border-white/15 shadow-sm">
            <svg viewBox="0 0 100 100" className="w-14 h-14" fill="none">
              {/* Mortarboard Apex Stroke Draw */}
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
              {/* Monumental U Pillars */}
              <path
                d="M 27,43 L 27,66 C 27,79 37,87 50,87 C 63,87 73,79 73,66 L 73,43"
                stroke="currentColor"
                strokeWidth="7.5"
                strokeLinecap="square"
                strokeDasharray="150"
                style={{ ['--stroke-len' as string]: 150 }}
                className="text-[#00004E] dark:text-white animate-[unistudyStrokeDraw_0.75s_cubic-bezier(0.22,1,0.36,1)_0.12s_both]"
              />
              {/* Central Beacon Diamond */}
              <polygon
                points="50,48 44,59 50,70 56,59"
                fill="#D89A06"
                className="animate-[unistudyFadeSoft_0.45s_ease-out_0.35s_both]"
              />
            </svg>
          </div>
        </div>

        {/* Masked Editorial Wordmark Reveal */}
        <div className="mt-5 flex flex-col items-center">
          <div className="overflow-hidden">
            <h1 className="text-3xl sm:text-4xl font-black tracking-[-0.04em] leading-none text-[#00004E] dark:text-white animate-[unistudyMaskRise_0.6s_cubic-bezier(0.16,1,0.3,1)_0.12s_both]">
              UNISTUDY
            </h1>
          </div>

          {/* Expanding Gold Hairline Rule */}
          <div className="w-52 sm:w-64 h-px bg-[#00004E]/15 dark:bg-white/15 my-3 relative overflow-hidden">
            <div className="absolute inset-0 bg-[#D89A06] origin-center animate-[unistudyRuleExpand_0.75s_cubic-bezier(0.16,1,0.3,1)_0.22s_both]" />
          </div>

          <div className="overflow-hidden">
            <p className="text-[11px] font-mono uppercase tracking-[0.26em] text-[#00004E]/65 dark:text-white/60 animate-[unistudyMaskRise_0.55s_cubic-bezier(0.16,1,0.3,1)_0.28s_both]">
              University of Professional Studies
            </p>
          </div>
        </div>

        {/* Precision Calibration Readout (3 real workspace modules) */}
        <div className="mt-7 flex flex-wrap items-center justify-center gap-4 sm:gap-6 text-[10px] font-mono uppercase tracking-[0.16em]">
          {CALIBRATION_MODULES.map((label, idx) => {
            const isReady = stepIdx >= idx;
            return (
              <div
                key={label}
                className={cn(
                  'flex items-center gap-1.5 transition-opacity duration-300',
                  isReady ? 'opacity-100 text-[#00004E] dark:text-white' : 'opacity-30'
                )}
              >
                <span
                  className={cn(
                    'w-1.5 h-1.5 rounded-xs transition-colors duration-200',
                    isReady ? 'bg-[#D89A06]' : 'bg-current'
                  )}
                />
                <span>{label}</span>
              </div>
            );
          })}
        </div>
      </main>

      {/* Bottom Archival Colophon */}
      <footer className="relative z-10 w-full max-w-5xl mx-auto flex items-center justify-between border-t border-[#00004E]/12 dark:border-white/12 pt-3 text-[10px] font-mono uppercase tracking-[0.16em] text-[#00004E]/50 dark:text-white/45">
        <span>Lecture Decks · Past Papers · Graph Studio</span>
        <span className="tabular-nums">Edition 2026</span>
      </footer>
    </div>
  );
}
