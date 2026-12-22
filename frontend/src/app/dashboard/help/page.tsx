'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BookOpen, ChevronRight, LifeBuoy, PlayCircle, Search, Sparkles } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useOnboarding } from '@/components/onboarding/OnboardingProvider';

type Article = { id: string; slug: string; category: string; title: string; body: string; role: string; sort_order: number };

export default function HelpCenterPage() {
  const router = useRouter();
  const { startTour, openWelcome, role } = useOnboarding();
  const [articles, setArticles] = useState<Article[]>([]);
  const [query, setQuery] = useState('');
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/help/content', { cache: 'no-store' });
        const json = await res.json();
        const rows = Array.isArray(json?.articles) ? json.articles : [];
        setArticles(rows);
        setActiveSlug((prev) => prev || rows[0]?.slug || null);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return articles;
    return articles.filter(a => [a.title, a.category, a.body].some(v => (v || '').toLowerCase().includes(q)));
  }, [articles, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, Article[]>();
    for (const a of filtered) {
      const arr = map.get(a.category) || [];
      arr.push(a);
      map.set(a.category, arr);
    }
    return Array.from(map.entries());
  }, [filtered]);

  const active = filtered.find(a => a.slug === activeSlug) || articles.find(a => a.slug === activeSlug) || filtered[0] || articles[0] || null;

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-10">
      <header className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#D89A06]/30 bg-[#FEF8E7] dark:bg-[#D89A06]/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#00004E] dark:text-[#D89A06]">
              <LifeBuoy className="w-3.5 h-3.5 text-[#D89A06]" /> Help Center
            </div>
            <h1 className="text-2xl sm:text-3xl font-normal tracking-tight text-foreground">Help & Tutorials</h1>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Learn how to use UniStudy, replay the guided tour, and find answers to common questions.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => openWelcome()} className="cursor-pointer">
              <Sparkles className="w-4 h-4 mr-2 text-[#D89A06]" /> Welcome guide
            </Button>
            <Button onClick={() => { router.push('/dashboard'); setTimeout(() => startTour(role === 'admin' ? 'student_core_v2' : 'student_core_v2'), 250); }} className="bg-[#00004E] hover:bg-[#000038] text-white dark:bg-[#D89A06] dark:text-[#00004E] cursor-pointer">
              <PlayCircle className="w-4 h-4 mr-2" /> Replay guided tour
            </Button>
          </div>
        </div>

        <div className="mt-4 relative max-w-xl">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search help topics..." className="pl-9 h-10" />
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <aside className="lg:col-span-4 space-y-4">
          <Card className="p-4 border-border/80">
            <h2 className="text-sm font-semibold text-foreground mb-3">Topics</h2>
            {loading ? (
              <p className="text-sm text-muted-foreground">Loading help topics...</p>
            ) : grouped.length === 0 ? (
              <p className="text-sm text-muted-foreground">No help topics match your search.</p>
            ) : (
              <div className="space-y-4">
                {grouped.map(([category, items]) => (
                  <div key={category}>
                    <p className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground mb-2">{category}</p>
                    <div className="space-y-1">
                      {items.map((item) => (
                        <button
                          key={item.slug}
                          type="button"
                          onClick={() => setActiveSlug(item.slug)}
                          className={`w-full text-left px-3 py-2 rounded-lg border text-sm transition-colors cursor-pointer ${active?.slug === item.slug ? 'bg-[#00004E] text-white border-[#00004E] dark:bg-[#D89A06] dark:text-[#00004E] dark:border-[#D89A06]' : 'bg-background border-border/70 hover:bg-muted/40 text-foreground'}`}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate">{item.title}</span>
                            <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${active?.slug === item.slug ? 'opacity-90' : 'text-muted-foreground'}`} />
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-4 border-border/80 bg-[#F8F9FD] dark:bg-[#0A0A28]">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-lg bg-[#FEF8E7] dark:bg-[#D89A06]/15 border border-[#D89A06]/25 flex items-center justify-center shrink-0">
                <BookOpen className="w-4 h-4 text-[#00004E] dark:text-[#D89A06]" />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground">Need more help?</p>
                <p className="text-xs text-muted-foreground mt-1 leading-relaxed">Contact Student Helpdesk for account, billing, or course content support.</p>
                <button type="button" onClick={() => router.push('/support')} className="mt-2 text-xs font-semibold text-[#00004E] dark:text-[#D89A06] hover:underline cursor-pointer">Go to Support</button>
              </div>
            </div>
          </Card>
        </aside>

        <main className="lg:col-span-8">
          <Card className="p-5 sm:p-6 border-border/80 min-h-[320px]">
            {!active ? (
              <p className="text-sm text-muted-foreground">Select a help topic.</p>
            ) : (
              <article className="space-y-4">
                <div>
                  <p className="text-[10px] uppercase tracking-wider font-semibold text-[#D89A06]">{active.category}</p>
                  <h2 className="text-xl font-semibold text-foreground mt-1">{active.title}</h2>
                </div>
                <div className="prose prose-sm dark:prose-invert max-w-none">
                  {active.body.split('\n').map((line, i) => {
                    const trimmed = line.trim();
                    if (!trimmed) return <div key={i} className="h-2" />;
                    if (/^\d+\./.test(trimmed) || /^- /.test(trimmed)) {
                      return <p key={i} className="text-sm text-muted-foreground leading-relaxed my-1">{trimmed}</p>;
                    }
                    return <p key={i} className="text-sm text-muted-foreground leading-relaxed my-2">{line}</p>;
                  })}
                </div>
              </article>
            )}
          </Card>
        </main>
      </div>
    </div>
  );
}
