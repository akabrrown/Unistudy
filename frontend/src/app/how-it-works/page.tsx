"use client";

import React from "react";
import Link from "next/link";
import { MarketingNavbar } from "@/components/layout/MarketingNavbar";
import { MarketingFooter } from "@/components/layout/MarketingFooter";
import { ArrowRight } from "lucide-react";

const STEPS = [
  { num: "1", title: "Upload your material", text: "Add your lecture slides, notes, or photos." },
  { num: "2", title: "Learn with clarity", text: "Get explanations linked to the exact slide." },
  { num: "3", title: "Practice for exams", text: "Try real past questions and see what to improve." },
];

export default function HowItWorksPage() {
  return (
    <div className="min-h-[100dvh] bg-[#F8F9FD] dark:bg-[#040416] transition-colors">
      <MarketingNavbar />
      <main id="main-content" className="max-w-6xl mx-auto px-6 sm:px-8 py-16 md:py-24 space-y-16">
        <div className="grid lg:grid-cols-2 gap-8 items-center">
          <div className="space-y-4">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#00004E] dark:text-[#D89A06] border-l-2 border-[#D89A06] pl-3">
              How it works
            </div>
            <h1 className="text-4xl md:text-5xl font-normal text-[#00004E] dark:text-white tracking-tight">
              From class materials to exam confidence.
            </h1>
            <p className="text-base text-[#4B526B] dark:text-[#A3A8C2] max-w-xl">
              Upload your slides, learn with clear explanations, and practice with real exam-style questions.
            </p>
            <Link href="/signup" className="inline-flex items-center justify-center gap-2 bg-[#00004E] hover:bg-[#000038] text-white dark:bg-[#D89A06] dark:text-[#00004E] dark:hover:bg-[#C48A05] px-6 py-3 rounded-xl font-semibold text-sm transition-colors">
              Start free <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
          <div className="relative overflow-hidden rounded-3xl border border-[#D89A06]/20 shadow-xl">
            <img
              src="https://images.unsplash.com/photo-1529070538774-1843cb3265df?auto=format&fit=crop&w=1200&q=80"
              alt="Students in a classroom learning together"
              className="h-[340px] w-full object-cover"
              loading="eager"
              referrerPolicy="no-referrer"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#00004E]/55 via-transparent to-transparent" />
          </div>
        </div>

        <section className="space-y-8">
          <div className="rounded-2xl overflow-hidden border border-border/80 bg-white dark:bg-[#0A0A28] shadow-sm">
            <img src="/images/marketing/study-flow.svg" alt="Three steps: upload material, learn with explanations, practice exam questions" className="w-full h-auto block" loading="lazy" />
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {STEPS.map((step) => (
              <div key={step.num} className="rounded-2xl border border-border/80 bg-white dark:bg-[#0A0A28] p-6 space-y-3 shadow-sm">
                <div className="w-10 h-10 rounded-xl bg-[#00004E] dark:bg-[#D89A06] text-[#D89A06] dark:text-[#00004E] flex items-center justify-center font-mono font-bold">{step.num}</div>
                <h2 className="text-lg font-bold text-[#00004E] dark:text-white">{step.title}</h2>
                <p className="text-sm text-[#4B526B] dark:text-[#A3A8C2] leading-relaxed">{step.text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="grid lg:grid-cols-2 gap-6 items-stretch">
          <div className="relative overflow-hidden rounded-2xl border border-border/80 min-h-[300px]">
            <img src="https://images.unsplash.com/photo-1523580494863-6f3031224c94?auto=format&fit=crop&w=1200&q=80" alt="University students on graduation day" className="absolute inset-0 w-full h-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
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
        </section>
      </main>
      <MarketingFooter />
    </div>
  );
}
