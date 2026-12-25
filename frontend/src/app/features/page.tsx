"use client";

import React, { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { MarketingNavbar } from "@/components/layout/MarketingNavbar";
import { MarketingFooter } from "@/components/layout/MarketingFooter";
import { ArrowRight, Layers, Award, Calculator, FileText, CheckCircle2 } from "lucide-react";
import { Reveal } from "@/components/ui/Reveal";

const TABS = [
  {
    id: "slides",
    label: "Slide Studio",
    icon: Layers,
    heading: "Understand your lecture slides",
    summary: "Upload your slides and get clear explanations linked to the exact slide.",
    image: "/images/marketing/slide-to-exam.svg",
    imageAlt: "Diagram showing lecture slides matched to a past exam question",
    points: ["Explanations linked to slide numbers", "Flashcards from your own material", "Printable revision summaries"],
  },
  {
    id: "exams",
    label: "Past Papers",
    icon: Award,
    heading: "Practice real past questions",
    summary: "Sit timed past papers and see where you gained or lost marks.",
    image: "/images/marketing/exam-simulator.svg",
    imageAlt: "Exam simulator showing a timed question and score",
    points: ["Real past paper archive", "Timed exam practice", "Clear answer feedback"],
  },
  {
    id: "math",
    label: "Math & Graphs",
    icon: Calculator,
    heading: "Solve and plot with confidence",
    summary: "Work through calculations and see graphs clearly.",
    image: "/images/marketing/math-graph.svg",
    imageAlt: "Graph showing plotted functions, roots, and intersection",
    points: ["Step-by-step working", "Clean graph plots", "Handwritten note support"],
  },
  {
    id: "essay",
    label: "Essay Feedback",
    icon: FileText,
    heading: "Improve your writing before you submit",
    summary: "Get clear feedback on structure, evidence, and clarity.",
    image: "/images/marketing/essay-feedback.svg",
    imageAlt: "Essay feedback showing draft comments and rubric score",
    points: ["Simple rubric score", "Clear improvement points", "Stronger draft guidance"],
  },
] as const;

export default function FeaturesPage() {
  const [active, setActive] = useState(0);
  const tab = TABS[active];

  return (
    <div className="min-h-[100dvh] bg-[#F8F9FD] dark:bg-[#040416] transition-colors">
      <MarketingNavbar />
      <main id="main-content" className="max-w-7xl mx-auto px-6 sm:px-8 pb-16 md:pb-24 space-y-16">
        {/* Hero */}
        <section className="relative min-h-[620px] md:min-h-[700px] flex items-end -mx-6 sm:-mx-8 overflow-hidden">
          <img
            src="/images/marketing/students-collab.jpg"
            alt="Students collaborating and studying together"
            className="absolute inset-0 h-full w-full object-cover"
            loading="eager"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#00004E]/88 via-[#00004E]/60 to-[#00004E]/20" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#00004E]/70 via-transparent to-[#00004E]/15" />
          <div className="relative z-10 max-w-7xl mx-auto px-6 sm:px-8 pt-28 pb-16 md:pt-32 md:pb-20 w-full">
            <div className="max-w-3xl space-y-6">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#D89A06] border-l-2 border-[#D89A06] pl-3 anim-fade-up anim-delay-1">
                Academic Tools
              </div>
              <h1 className="text-4xl md:text-6xl font-normal text-white tracking-tight leading-tight text-balance anim-fade-up anim-delay-2">
                Tools built for real study sessions.
              </h1>
              <p className="text-base md:text-xl text-white/85 leading-relaxed max-w-2xl anim-fade-up anim-delay-3">
                Learn from your own slides, practice real past questions, and get clear explanations when you need them.
              </p>
              <div className="anim-fade-up anim-delay-4">
                <Link href="/signup" className="inline-flex items-center justify-center gap-2 bg-[#D89A06] hover:bg-[#C48A05] text-[#00004E] px-7 py-4 rounded-xl font-bold text-sm transition-colors shadow-lg">
                  Start studying free <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Tabs + visual */}
        <Reveal className="space-y-6">
          <div className="flex flex-wrap gap-2">
            {TABS.map((t, i) => {
              const Icon = t.icon;
              const selected = i === active;
              return (
                <button key={t.id} type="button" onClick={() => setActive(i)}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border transition-colors ${selected ? "bg-[#00004E] text-white border-[#00004E] dark:bg-[#D89A06] dark:text-[#00004E] dark:border-[#D89A06]" : "bg-white dark:bg-[#0A0A28] text-[#4B526B] dark:text-[#A3A8C2] border-border/80 hover:border-[#D89A06]/50"}`}>
                  <Icon className="w-4 h-4" />
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="grid lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-5 space-y-5">
              <p className="text-xs font-mono font-semibold text-[#D89A06] uppercase tracking-wider">{tab.label}</p>
              <h2 className="text-3xl font-bold text-[#00004E] dark:text-white tracking-tight">{tab.heading}</h2>
              <p className="text-base text-[#4B526B] dark:text-[#A3A8C2] leading-relaxed">{tab.summary}</p>
              <ul className="space-y-3">
                {tab.points.map((point) => (
                  <li key={point} className="flex items-center gap-3 text-sm text-[#00004E] dark:text-white">
                    <CheckCircle2 className="w-4 h-4 text-[#D89A06] shrink-0" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="lg:col-span-7">
              <div className="rounded-2xl overflow-hidden border border-border/80 bg-white dark:bg-[#0A0A28] shadow-lg transition-all duration-300 hover:shadow-xl">
                <img src={tab.image} alt={tab.imageAlt} className="w-full h-auto block" loading="lazy" />
              </div>
            </div>
          </div>
        </Reveal>

        {/* Human proof / trust */}
        <section className="grid md:grid-cols-3 gap-6">
          {[
            { src: "/images/marketing/students-laptop.jpg", alt: "Student studying on a laptop", title: "Study anywhere", text: "On your laptop or phone, whenever you have time." },
            { src: "/images/marketing/students-group.jpg", alt: "Students working together", title: "Learn together", text: "Share explanations and prepare with friends." },
            { src: "/images/marketing/exam-prep.jpg", alt: "Student preparing for exams", title: "Ready for exams", text: "Practice the way you will be tested." },
          ].map((card, i) => (
            <Reveal key={card.title} delay={i * 0.1} className="rounded-2xl overflow-hidden border border-border/80 bg-white dark:bg-[#0A0A28] shadow-sm transition-all duration-300 hover:shadow-lg hover:-translate-y-1">
              <img src={card.src} alt={card.alt} className="h-52 w-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
              <div className="p-5 space-y-1.5">
                <h3 className="text-base font-bold text-[#00004E] dark:text-white">{card.title}</h3>
                <p className="text-sm text-[#4B526B] dark:text-[#A3A8C2]">{card.text}</p>
              </div>
            </Reveal>
          ))}
        </section>

        <div className="flex justify-center">
          <Link href="/signup" className="inline-flex items-center justify-center gap-2 bg-[#00004E] hover:bg-[#000038] text-white dark:bg-[#D89A06] dark:text-[#00004E] dark:hover:bg-[#C48A05] px-8 py-4 rounded-xl font-bold text-sm transition-colors shadow-sm">
            Create free account <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </main>
      <MarketingFooter />
    </div>
  );
}
