"use client";

import React from "react";
import Link from "next/link";
import { MarketingNavbar } from "@/components/layout/MarketingNavbar";
import { MarketingFooter } from "@/components/layout/MarketingFooter";
import { ArrowRight } from "lucide-react";
import { Reveal } from "@/components/ui/Reveal";

const STEPS = [
  { num: "1", title: "Upload your material", text: "Add your lecture slides, notes, or photos." },
  { num: "2", title: "Learn with clarity", text: "Get explanations linked to the exact slide." },
  { num: "3", title: "Practice for exams", text: "Try real past questions and see what to improve." },
];

export default function HowItWorksPage() {
  return (
    <div className="min-h-[100dvh] bg-[#F8F9FD] dark:bg-[#040416] transition-colors">
      <MarketingNavbar />
      <main id="main-content" className="max-w-6xl mx-auto px-6 sm:px-8 pb-16 md:pb-24 space-y-16">
        <section className="relative min-h-[620px] md:min-h-[700px] flex items-end -mx-6 sm:-mx-8 overflow-hidden">
          <img
            src="/images/marketing/classroom.jpg"
            alt="Students in a classroom learning together"
            className="absolute inset-0 h-full w-full object-cover"
            loading="eager"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#00004E]/88 via-[#00004E]/60 to-[#00004E]/20" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#00004E]/70 via-transparent to-[#00004E]/15" />
          <div className="relative z-10 max-w-6xl mx-auto px-6 sm:px-8 pt-28 pb-16 md:pt-32 md:pb-20 w-full">
            <div className="max-w-3xl space-y-6">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#D89A06] border-l-2 border-[#D89A06] pl-3 anim-fade-up anim-delay-1">
                How it works
              </div>
              <h1 className="text-4xl md:text-6xl font-normal text-white tracking-tight anim-fade-up anim-delay-2">
                From class materials to exam confidence.
              </h1>
              <p className="text-base md:text-xl text-white/85 max-w-2xl anim-fade-up anim-delay-3">
                Upload your slides, learn with clear explanations, and practice with real exam-style questions.
              </p>
              <div className="anim-fade-up anim-delay-4">
                <Link href="/signup" className="inline-flex items-center justify-center gap-2 bg-[#D89A06] hover:bg-[#C48A05] text-[#00004E] px-7 py-4 rounded-xl font-bold text-sm transition-colors shadow-lg">
                  Start free <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </div>
          </div>
        </section>

        <Reveal className="space-y-8">
          <div className="rounded-2xl overflow-hidden border border-border/80 bg-white dark:bg-[#0A0A28] shadow-sm">
            <img src="/images/marketing/study-flow.svg" alt="Three steps: upload material, learn with explanations, practice exam questions" className="w-full h-auto block" loading="lazy" />
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {STEPS.map((step, i) => (
              <Reveal key={step.num} delay={i * 0.1} className="rounded-2xl border border-border/80 bg-white dark:bg-[#0A0A28] p-6 space-y-3 shadow-sm transition-all duration-300 hover:shadow-lg hover:-translate-y-1">
                <div className="w-10 h-10 rounded-xl bg-[#00004E] dark:bg-[#D89A06] text-[#D89A06] dark:text-[#00004E] flex items-center justify-center font-mono font-bold">{step.num}</div>
                <h2 className="text-lg font-bold text-[#00004E] dark:text-white">{step.title}</h2>
                <p className="text-sm text-[#4B526B] dark:text-[#A3A8C2] leading-relaxed">{step.text}</p>
              </Reveal>
            ))}
          </div>
        </Reveal>

        <Reveal className="grid lg:grid-cols-2 gap-6 items-stretch">
          <div className="relative overflow-hidden rounded-2xl border border-border/80 min-h-[300px]">
            <img src="/images/marketing/graduation.jpg" alt="University students on graduation day" className="absolute inset-0 w-full h-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#00004E]/75 via-[#00004E]/20 to-transparent" />
            <div className="absolute bottom-0 left-0 right-0 p-6">
              <p className="text-white text-2xl font-semibold">Built for the moment that matters.</p>
              <p className="text-white/80 text-sm mt-2">Walk into exams prepared.</p>
            </div>
          </div>
          <div className="rounded-2xl border border-border/80 bg-[#00004E] text-white p-8 md:p-10 flex flex-col justify-center gap-5">
            <p className="text-xs font-mono font-semibold text-[#D89A06] uppercase tracking-wider">Ready when you are</p>
            <h2 className="text-3xl font-bold tracking-tight">Start with your own slides today.</h2>
            <p className="text-white/75 text-sm leading-relaxed">Create a free account, upload a lecture, and see it in action.</p>
            <div>
              <Link href="/signup" className="inline-flex items-center justify-center gap-2 bg-[#D89A06] hover:bg-[#C48A05] text-[#00004E] px-6 py-3 rounded-xl font-bold text-sm transition-colors">
                Create free account <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        </Reveal>
      </main>
      <MarketingFooter />
    </div>
  );
}
