'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { BookOpen, BrainCircuit, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Upload, X } from 'lucide-react';

type TourStep = {
  id: string;
  title: string;
  description: string;
  href: string;
  cta: string;
  icon: React.ElementType;
  tip: string;
};

const STORAGE_KEY = 'unistudy.dashboard.tour.v1';

const STEPS: TourStep[] = [
  {
    id: 'dashboard',
    title: 'Your dashboard is home base',
    description: 'See what to study next, resume your last slide, and keep track of deadlines in one place.',
    href: '/dashboard',
    cta: 'Go to Dashboard',
    icon: CheckCircle2,
    tip: 'Start here whenever you log in.',
  },
  {
    id: 'courses',
    title: 'Add a course and upload slides',
    description: 'Create your course, then upload lecture slides or PDFs. UniStudy uses them to explain topics and generate study tools.',
    href: '/dashboard/courses?action=new',
    cta: 'Open Courses',
    icon: Upload,
    tip: 'One course per class keeps everything organized.',
  },
  {
    id: 'study',
    title: 'Study with the AI tutor',
    description: 'Open a lecture to read slide-by-slide explanations, ask questions, and get answers grounded in your materials.',
    href: '/dashboard/chat',
    cta: 'Open Study Tutor',
    icon: BrainCircuit,
    tip: 'Ask “Explain this slide like I am in Level 100”.',
  },
  {
    id: 'practice',
    title: 'Practice for exams',
    description: 'Use past papers and quizzes to test yourself. You will see what to fix before the real exam.',
    href: '/dashboard/past-papers',
    cta: 'Open Past Papers',
    icon: BookOpen,
    tip: 'Practice a little often beats cramming.',
  },
  {
    id: 'plan',
    title: 'Plan your week',
    description: 'Add exam dates and study sessions to your timetable so you always know what is due next.',
    href: '/dashboard/calendar?view=timetable',
    cta: 'Open Timetable',
    icon: CalendarDays,
    tip: 'Even 2–3 planned sessions a week makes a difference.',
  },
];

export function FirstTimeDashboardTour() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);

  const isWelcome = searchParams.get('welcome') === '1';

  useEffect(() => {
    if (pathname !== '/dashboard') return;
    let seen = false;
    try { seen = localStorage.getItem(STORAGE_KEY) === 'done'; } catch {}
    if (isWelcome && !seen) {
      setOpen(true);
      // Clean the URL so refresh doesn't reopen.
      router.replace('/dashboard');
    }
  }, [isWelcome, pathname, router]);

  const step = STEPS[stepIndex];
  const total = STEPS.length;
  const progress = Math.round(((stepIndex + 1) / total) * 100);

  const closeTour = (markDone = true) => {
    if (markDone) {
      try { localStorage.setItem(STORAGE_KEY, 'done'); } catch {}
    }
    setOpen(false);
  };

  const goNext = () => {
    if (stepIndex >= total - 1) {
      closeTour(true);
      return;
    }
    setStepIndex((i) => Math.min(total - 1, i + 1));
  };

  const goPrev = () => setStepIndex((i) => Math.max(0, i - 1));

  const goToStep = () => {
    try { localStorage.setItem(STORAGE_KEY, 'done'); } catch {}
    setOpen(false);
    router.push(step.href);
  };

  const Icon = step.icon;

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) closeTour(true); else setOpen(v); }}>
      <DialogContent showCloseButton={false} className="sm:max-w-lg p-0 overflow-hidden border-border/80">
        <div className="bg-[#00004E] text-white px-5 py-4 sm:px-6 sm:py-5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#D89A06]">Quick start guide</p>
              <DialogTitle className="text-white text-xl sm:text-2xl font-normal tracking-tight">Welcome to UniStudy</DialogTitle>
              <DialogDescription className="text-white/75 text-sm">
                A 1-minute tour to help you get set up.
              </DialogDescription>
            </div>
            <button type="button" onClick={() => closeTour(true)} className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-white/70 hover:text-white hover:bg-white/10 cursor-pointer" aria-label="Close tour">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <div className="h-1.5 flex-1 rounded-full bg-white/15 overflow-hidden">
              <div className="h-full bg-[#D89A06] rounded-full transition-all" style={{ width: `${progress}%` }} />
            </div>
            <span className="text-[11px] font-mono text-white/70 tabular-nums">{stepIndex + 1}/{total}</span>
          </div>
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 rounded-xl bg-[#FEF8E7] dark:bg-[#D89A06]/15 border border-[#D89A06]/30 flex items-center justify-center shrink-0">
              <Icon className="w-5 h-5 text-[#00004E] dark:text-[#D89A06]" />
            </div>
            <div className="space-y-1 min-w-0">
              <h2 className="text-base font-semibold text-foreground">{step.title}</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">{step.description}</p>
            </div>
          </div>

          <div className="rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
            <p className="text-xs text-muted-foreground"><span className="font-semibold text-foreground">Tip:</span> {step.tip}</p>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <button type="button" onClick={() => closeTour(true)} className="text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer self-start sm:self-auto">
              Skip tour
            </button>
            <div className="flex flex-wrap items-center gap-2 justify-end">
              <Button type="button" variant="outline" onClick={goPrev} disabled={stepIndex === 0} className="h-9 px-3 cursor-pointer">
                <ChevronLeft className="w-4 h-4 mr-1" /> Back
              </Button>
              <Button type="button" onClick={goToStep} variant="outline" className="h-9 px-3 cursor-pointer hidden sm:inline-flex">
                {step.cta}
              </Button>
              <Button type="button" onClick={goNext} className="h-9 px-4 bg-[#00004E] hover:bg-[#000038] text-white dark:bg-[#D89A06] dark:text-[#00004E] dark:hover:bg-[#C28905] cursor-pointer">
                {stepIndex === total - 1 ? 'Finish' : 'Next'}
                {stepIndex === total - 1 ? <CheckCircle2 className="w-4 h-4 ml-1.5" /> : <ChevronRight className="w-4 h-4 ml-1" />}
              </Button>
            </div>
          </div>

          <div className="flex items-center justify-center gap-1.5 pt-1" aria-label="Tour progress">
            {STEPS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                aria-label={`Go to step ${i + 1}`}
                onClick={() => setStepIndex(i)}
                className={`h-1.5 rounded-full transition-all cursor-pointer ${i === stepIndex ? 'w-5 bg-[#D89A06]' : 'w-1.5 bg-border hover:bg-muted-foreground/40'}`}
              />
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
