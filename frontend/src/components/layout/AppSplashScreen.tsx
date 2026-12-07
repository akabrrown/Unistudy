'use client';

import React, { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

const SESSION_BOOT_KEY = 'unistudy_app_booted_v1';

/**
 * Architectural cold-boot splash overlay for UniStudy Web & PWA launches.
 * Appears only once per browser session/PWA window launch, stays SSR-hydration safe,
 * and respects prefers-reduced-motion.
 */
export function AppSplashScreen() {
  const [phase, setPhase] = useState<'idle' | 'active' | 'exiting' | 'done'>('idle');
  const [barReady, setBarReady] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    try {
      if (window.sessionStorage.getItem(SESSION_BOOT_KEY) === '1') {
        setPhase('done');
        return;
      }
      window.sessionStorage.setItem(SESSION_BOOT_KEY, '1');
    } catch {
      setPhase('done');
      return;
    }

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setPhase('active');

    const rafId = window.requestAnimationFrame(() => {
      setBarReady(true);
    });

    const holdMs = reducedMotion ? 120 : 540;
    const exitMs = reducedMotion ? 100 : 240;

    const exitTimer = window.setTimeout(() => {
      setPhase('exiting');
    }, holdMs);

    const doneTimer = window.setTimeout(() => {
      setPhase('done');
    }, holdMs + exitMs);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, []);

  if (phase === 'idle' || phase === 'done') return null;

  return (
    <div
      aria-hidden="true"
      className={cn(
        'fixed inset-0 z-[9999] flex flex-col items-center justify-between px-6 py-8 transition-opacity duration-200 ease-out select-none',
        'bg-[#FAF9F6] text-[#00004E] dark:bg-[#050517] dark:text-white',
        phase === 'exiting' ? 'opacity-0 pointer-events-none' : 'opacity-100'
      )}
    >
      {/* Top hairline registration header */}
      <div className="w-full max-w-5xl flex items-center justify-between border-b border-[#00004E]/10 dark:border-white/10 pb-3 text-[11px] font-mono uppercase tracking-[0.18em] text-[#00004E]/55 dark:text-white/50">
        <span>UniStudy</span>
        <span>UPSA · Accra</span>
      </div>

      {/* Center brand mark & precision hairline progress */}
      <div className="flex flex-col items-center gap-6 my-auto">
        <div className="flex flex-col items-center gap-4">
          <div className="relative flex items-center justify-center w-20 h-20 rounded-2xl border border-[#00004E]/12 dark:border-white/12 bg-white dark:bg-[#0B0B28] shadow-xs">
            <img
              src="/brand/logo-icon.svg"
              alt=""
              className="w-11 h-11 object-contain dark:hidden"
            />
            <img
              src="/brand/logo-icon-reversed.svg"
              alt=""
              className="w-11 h-11 object-contain hidden dark:block"
            />
          </div>

          <div className="text-center space-y-1">
            <div className="text-xl font-bold tracking-tight text-[#00004E] dark:text-white">
              UniStudy
            </div>
            <div className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#00004E]/60 dark:text-white/55">
              Academic Study Workspace
            </div>
          </div>
        </div>

        {/* Hairline 2px precision indicator */}
        <div className="w-40 h-[2px] bg-[#00004E]/10 dark:bg-white/10 overflow-hidden rounded-full">
          <div
            className={cn(
              'h-full w-full origin-left bg-[#D89A06] transition-transform duration-500 ease-out',
              barReady ? 'scale-x-100' : 'scale-x-10'
            )}
          />
        </div>
      </div>

      {/* Bottom archival colophon */}
      <div className="w-full max-w-5xl flex items-center justify-between border-t border-[#00004E]/10 dark:border-white/10 pt-3 text-[11px] font-mono text-[#00004E]/50 dark:text-white/45">
        <span>Course Slides · Past Papers · Math Studio</span>
        <span className="tabular-nums">v2.0</span>
      </div>
    </div>
  );
}
