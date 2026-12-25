import Link from 'next/link';
import { MarketingNavbar } from '@/components/layout/MarketingNavbar';
import { MarketingFooter } from '@/components/layout/MarketingFooter';
import { LiveCmsSections } from '@/components/landing/LiveCmsSections';
import { ArrowRight } from 'lucide-react';

export const revalidate = 60;

export default function LandingPage() {
  return (
    <div className="min-h-[100dvh] bg-[#F8F9FD] dark:bg-[#040416] text-[#00004E] dark:text-white transition-colors selection:bg-[#D89A06] selection:text-[#00004E]">
      <MarketingNavbar />

      {/* Hero Section */}
      <section className="relative overflow-hidden min-h-[calc(100svh-5rem)] flex items-center border-b border-border/60 dark:border-white/10">
        <div className="absolute top-0 right-1/4 w-[520px] h-[520px] bg-gradient-to-br from-[#FEF8E7] to-[#D89A06]/10 dark:from-[#D89A06]/10 dark:to-transparent rounded-full blur-[130px] pointer-events-none -z-10" />

        <div className="max-w-7xl mx-auto px-6 sm:px-8 py-14 md:py-20 w-full">
          <div className="grid lg:grid-cols-12 gap-12 lg:gap-10 items-center">
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#00004E] dark:text-[#D89A06] border-l-2 border-[#D89A06] pl-3">
                <span>University of Professional Studies, Accra · Academic Study Suite</span>
              </div>

              <h1 className="text-4xl sm:text-5xl lg:text-[58px] font-normal leading-[1.06] tracking-tight text-[#00004E] dark:text-white text-balance">
                Master Your Coursework.{' '}
                <span className="text-[#D89A06]">Walk Into Finals Ready.</span>
              </h1>

              <p className="text-base md:text-lg text-[#3A4363] dark:text-[#A3A8C2] leading-relaxed max-w-lg">
                Upload your lecture slides and past papers for cited slide notes, 120-minute timed mock exams, and step-by-step math solutions.
              </p>

              <div className="pt-1 flex flex-wrap items-center gap-3.5">
                <Link
                  href="/signup"
                  className="inline-flex items-center justify-center gap-2 bg-[#00004E] hover:bg-[#000038] text-white border border-[#D89A06] dark:bg-[#D89A06] dark:text-[#00004E] dark:hover:bg-[#C28905] px-6 py-3.5 rounded-xl font-bold text-sm transition-all shadow-xs cursor-pointer active:scale-[0.98]"
                >
                  <span>Open Student Workspace</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>

                <Link
                  href="/features"
                  className="inline-flex items-center justify-center gap-2 bg-white hover:bg-muted dark:bg-white/5 dark:hover:bg-white/10 text-[#00004E] dark:text-white border border-border px-6 py-3.5 rounded-xl font-semibold text-sm transition-colors cursor-pointer active:scale-[0.98]"
                >
                  <span>Explore Academic Tools</span>
                </Link>
              </div>

              <p className="pt-2 text-sm text-[#4B526B] dark:text-[#A3A8C2]">
                Built for UPSA students. Cited to your slides. Ready for exams.
              </p>
            </div>

            {/* Real student image */}
            <div className="lg:col-span-5 relative">
              <div className="relative overflow-hidden rounded-3xl border border-[#D89A06]/25 shadow-2xl min-h-[420px] lg:min-h-[72svh] anim-image-reveal anim-delay-2">
                <img
                  src="/images/marketing/students-laptop.jpg"
                  alt="Student studying with a laptop and notes"
                  className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 hover:scale-[1.02]"
                  loading="eager"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#00004E]/75 via-transparent to-transparent" />
                <div className="absolute bottom-0 left-0 right-0 p-5">
                  <p className="text-white text-lg font-semibold">Study smarter, not longer.</p>
                  <p className="text-white/80 text-sm mt-1">Built for real students preparing for real exams.</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Asymmetric Study Architecture */}
      <section className="py-20 md:py-24 max-w-7xl mx-auto px-6 sm:px-8">
        <div className="max-w-2xl mb-10 space-y-2">
          <h2 className="text-3xl md:text-4xl font-normal tracking-tight text-[#00004E] dark:text-white">
            Anchored to Your Lecturer&apos;s Slides.
          </h2>
          <p className="text-sm md:text-base text-[#4B526B] dark:text-[#A3A8C2]">
            Click any topic below to inspect how slide decks connect directly to past examination papers.
          </p>
        </div>

        <div className="grid lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-7 rounded-2xl border border-border/80 bg-white dark:bg-[#0A0A28] p-6 md:p-7 flex flex-col justify-between space-y-5 shadow-2xs">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-muted-foreground font-mono">
                <span>SLIDE-TO-EXAM MATCHER</span>
                <span>PDF · PPTX · Photos</span>
              </div>
              <h3 className="text-xl md:text-2xl font-bold text-[#00004E] dark:text-white tracking-tight">
                Match lecture slides to past exam questions automatically
              </h3>
            </div>

            <div className="rounded-2xl overflow-hidden border border-border/80 bg-white dark:bg-[#0A0A28] shadow-sm transition-all duration-300 hover:shadow-lg hover:-translate-y-1">
              <img
                src="/images/marketing/slide-to-exam.svg"
                alt="Diagram showing lecture slides matched to a past exam question"
                className="w-full h-auto block"
                loading="lazy"
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-xs text-muted-foreground">
                From your slide deck to the exact exam question.
              </span>
              <Link
                href="/signup"
                className="text-xs font-bold text-[#00004E] dark:text-[#D89A06] hover:underline inline-flex items-center gap-1"
              >
                Try with your slides <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col gap-6">
            <div className="rounded-2xl border border-border/80 bg-white dark:bg-[#0A0A28] overflow-hidden shadow-sm transition-all duration-300 hover:shadow-lg hover:-translate-y-1">
              <img src="/images/marketing/exam-simulator.svg" alt="Timed past paper exam simulator showing multiple choice and score" className="w-full h-auto block" loading="lazy" />
              <div className="p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-[#00004E] dark:text-white">Practice real past papers</p>
                  <p className="text-xs text-muted-foreground">Timed. Marked. Explained.</p>
                </div>
                <Link href="/signup" className="text-xs font-bold text-[#00004E] dark:text-[#D89A06] hover:underline shrink-0">Browse papers &rarr;</Link>
              </div>
            </div>

            <div className="rounded-2xl border border-[#D89A06]/25 overflow-hidden shadow-sm relative">
              <img src="/images/marketing/students-collab.jpg" alt="Students studying together on campus" className="w-full h-52 object-cover block" loading="lazy" referrerPolicy="no-referrer" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#00004E]/85 via-[#00004E]/25 to-transparent" />
              <div className="absolute bottom-0 left-0 right-0 p-4 flex items-end justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-white">Built for real campus life</p>
                  <p className="text-xs text-white/75">Study alone or with friends.</p>
                </div>
                <Link href="/features" className="text-xs font-bold text-[#D89A06] hover:underline shrink-0">See tools &rarr;</Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Academic Integrity Callout */}
      <section className="py-10 max-w-7xl mx-auto px-6 sm:px-8">
        <div className="rounded-2xl overflow-hidden border border-border/80 bg-white dark:bg-[#0A0A28] shadow-sm grid lg:grid-cols-2">
          <div className="relative min-h-[280px]">
            <img src="/images/marketing/students-group.jpg" alt="Students studying together at a table" className="absolute inset-0 w-full h-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#00004E]/30 to-transparent" />
          </div>
          <div className="p-8 md:p-10 flex flex-col justify-center gap-5">
            <h3 className="text-2xl md:text-3xl font-semibold text-[#00004E] dark:text-white tracking-tight">
              Learn it properly. Pass it confidently.
            </h3>
            <p className="text-sm md:text-base text-[#3A4363] dark:text-[#A3A8C2] leading-relaxed">
              UniStudy helps you understand your own course material with clear explanations and practice. No shortcuts.
            </p>
            <div className="flex flex-wrap gap-3">
              <Link href="/academic-integrity" className="px-5 py-3 rounded-xl font-bold text-xs bg-[#00004E] text-white hover:bg-[#000038] dark:bg-[#D89A06] dark:text-[#00004E] transition-colors">
                Our integrity promise
              </Link>
              <Link href="/how-it-works" className="px-5 py-3 rounded-xl font-semibold text-xs bg-muted/50 hover:bg-muted text-foreground border border-border transition-colors">
                See how it works
              </Link>
            </div>
          </div>
        </div>
      </section>

      <LiveCmsSections />
      <MarketingFooter />
    </div>
  );
}


