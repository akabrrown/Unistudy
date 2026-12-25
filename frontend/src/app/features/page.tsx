"use client";

import React, { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { MarketingNavbar } from "@/components/layout/MarketingNavbar";
import { MarketingFooter } from "@/components/layout/MarketingFooter";
import { ArrowRight, Layers, Award, Calculator, FileText, CheckCircle2 } from "lucide-react";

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
      <main id="main-content" className="max-w-7xl mx-auto px-6 sm:px-8 py-16 md:py-24 space-y-16">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 items-center">
          <div className="space-y-4">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#00004E] dark:text-[#D89A06] border-l-2 border-[#D89A06] pl-3">
              Academic Tools
            </div>
            <h1 className="text-4xl md:text-5xl font-normal text-[#00004E] dark:text-white tracking-tight leading-tight text-balance">
              Tools built for real study sessions.
            </h1>
            <p className="text-base md:text-lg text-[#4B526B] dark:text-[#A3A8C2] leading-relaxed max-w-xl">
              Learn from your own slides, practice real past questions, and get clear explanations when you need them.
            </p>
            <Link href="/signup" className="inline-flex items-center justify-center gap-2 bg-[#00004E] hover:bg-[#000038] text-white dark:bg-[#D89A06] dark:text-[#00004E] dark:hover:bg-[#C48A05] px-6 py-3 rounded-xl font-semibold text-sm transition-colors">
              Start studying free <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
          <div className="relative overflow-hidden rounded-3xl border border-[#D89A06]/20 shadow-xl">
            <img
              src="https://images.unsplash.com/photo-1522202176988-66273c2fd55f?auto=format&fit=crop&w=1200&q=80"
              alt="Students collaborating and studying together"
              className="h-[340px] w-full object-cover"
              loading="eager"
              referrerPolicy="no-referrer"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#00004E]/55 via-transparent to-transparent" />
          </div>
        </div>

        {/* Tabs + visual */}
        <section className="space-y-6">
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
              <div className="rounded-2xl overflow-hidden border border-border/80 bg-white dark:bg-[#0A0A28] shadow-lg">
                <img src={tab.image} alt={tab.imageAlt} className="w-full h-auto block" loading="lazy" />
              </div>
            </div>
          </div>
        </section>

        {/* Human proof / trust */}
        <section className="grid md:grid-cols-3 gap-6">
          {[
            { src: "https://images.unsplash.com/photo-1531482615713-2afd69097998?auto=format&fit=crop&w=900&q=80", alt: "Student studying on a laptop", title: "Study anywhere", text: "On your laptop or phone, whenever you have time." },
            { src: "https://images.unsplash.com/photo-1523240795612-9a054b0db644?auto=format&fit=crop&w=900&q=80", alt: "Students working together", title: "Learn together", text: "Share explanations and prepare with friends." },
            { src: "https://images.unsplash.com/photo-1434030216411-0b793f4b4173?auto=format&fit=crop&w=900&q=80", alt: "Student preparing for exams", title: "Ready for exams", text: "Practice the way you will be tested." },
          ].map((card) => (
            <div key={card.title} className="rounded-2xl overflow-hidden border border-border/80 bg-white dark:bg-[#0A0A28] shadow-sm">
              <img src={card.src} alt={card.alt} className="h-52 w-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
              <div className="p-5 space-y-1.5">
                <h3 className="text-base font-bold text-[#00004E] dark:text-white">{card.title}</h3>
                <p className="text-sm text-[#4B526B] dark:text-[#A3A8C2]">{card.text}</p>
              </div>
            </div>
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
