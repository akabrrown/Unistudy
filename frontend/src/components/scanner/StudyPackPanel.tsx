'use client';

import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import {
  BookOpen,
  Layers,
  CheckCircle2,
  XCircle,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Copy,
  Check,
  Printer,
  Loader2,
  FileText,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import type { StudyPack } from '../../../../shared/lib/studyPack';

interface StudyPackPanelProps {
  pack: StudyPack | null;
  loading: boolean;
  hasScannedNotes: boolean;
  onGenerateFromNotes: () => void;
  onGenerateFromTopic: (topic: string) => void;
}

type PackTab = 'sheet' | 'flashcards' | 'quiz';

export function StudyPackPanel({
  pack,
  loading,
  hasScannedNotes,
  onGenerateFromNotes,
  onGenerateFromTopic,
}: StudyPackPanelProps) {
  const [tab, setTab] = useState<PackTab>('sheet');
  const [topicInput, setTopicInput] = useState('');
  const [topicError, setTopicError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Flashcards interactive state
  const [cardIdx, setCardIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);

  // Quiz interactive state
  const [answers, setAnswers] = useState<Record<number, number>>({});

  const handleTopicSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = topicInput.trim();
    if (trimmed.length < 3) {
      setTopicError('Enter a lesson topic (at least 3 characters).');
      return;
    }
    setTopicError(null);
    setCardIdx(0);
    setFlipped(false);
    setAnswers({});
    onGenerateFromTopic(trimmed);
  };

  const handleCopySheet = async () => {
    if (!pack) return;
    const text = [
      `# ${pack.title}`,
      '',
      pack.revisionSummary,
      '',
      '## Key Exam Takeaways',
      ...pack.keyTakeaways.map((t) => `- ${t}`),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success('Revision sheet copied.');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Could not copy to clipboard.');
    }
  };

  const handlePrintSheet = () => {
    if (typeof window !== 'undefined') window.print();
  };

  const answeredCount = Object.keys(answers).length;
  const correctCount = pack
    ? pack.quiz.reduce(
        (acc, q, idx) => (answers[idx] === q.correctIndex ? acc + 1 : acc),
        0
      )
    : 0;

  if (loading) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-3 text-center">
        <Loader2 className="w-6 h-6 animate-spin text-[#D89A06]" />
        <p className="text-sm font-semibold text-foreground">
          Building Revision Sheet, Flashcards &amp; Quiz...
        </p>
        <p className="text-xs text-muted-foreground">Usually takes 5–10 seconds.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Quick Generator Bar (from scanned notes OR typed topic) */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pb-4 border-b border-border/60">
        <form onSubmit={handleTopicSubmit} noValidate className="flex-1 flex items-center gap-2">
          <input
            type="text"
            value={topicInput}
            onChange={(e) => {
              setTopicInput(e.target.value);
              if (topicError) setTopicError(null);
            }}
            aria-label="Lesson topic"
            aria-invalid={Boolean(topicError)}
            placeholder="Type any lesson topic (e.g. Python Functions & try-except)..."
            className="flex-1 h-9 rounded-lg border border-border bg-background px-3 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-[#D89A06]"
          />
          <button
            type="submit"
            className="h-9 px-3.5 rounded-lg border border-border bg-background hover:border-[#D89A06] text-xs font-semibold text-foreground transition-colors cursor-pointer shrink-0"
          >
            From Topic
          </button>
        </form>

        {hasScannedNotes && (
          <button
            type="button"
            onClick={() => {
              setCardIdx(0);
              setFlipped(false);
              setAnswers({});
              onGenerateFromNotes();
            }}
            className="h-9 px-4 rounded-lg bg-[#00004E] text-white hover:bg-[#00003E] dark:bg-[#D89A06] dark:text-[#00004E] dark:hover:bg-[#C28905] text-xs font-semibold transition-colors cursor-pointer shrink-0"
          >
            Build from Scanned Notes
          </button>
        )}
      </div>

      {topicError && (
        <p role="alert" className="text-xs font-medium text-[#A32D2D] dark:text-red-400 -mt-4">
          {topicError}
        </p>
      )}

      {!pack ? (
        <div className="py-12 text-center space-y-2 max-w-md mx-auto">
          <FileText className="w-7 h-7 mx-auto text-muted-foreground/70" />
          <p className="text-sm font-semibold text-foreground">No Study Pack generated yet</p>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Scan a page of class notes and click <strong>Build from Scanned Notes</strong>, or type any lesson topic above to generate a revision sheet, flashcards, and a 5-question quiz in one step.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Pack Header & Sub-Tabs */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="text-base font-semibold text-[#00004E] dark:text-white truncate">
              {pack.title}
            </h3>

            <div className="flex items-center gap-1 border-b border-border/60 sm:border-b-0">
              {(
                [
                  { id: 'sheet', label: 'Revision Sheet', icon: BookOpen },
                  { id: 'flashcards', label: `Flashcards (${pack.flashcards.length})`, icon: Layers },
                  { id: 'quiz', label: `Quiz (${pack.quiz.length})`, icon: CheckCircle2 },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer',
                      active
                        ? 'border-[#D89A06] text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <Icon className={cn('w-3.5 h-3.5', active ? 'text-[#D89A06]' : 'text-muted-foreground')} />
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 1. Revision Sheet */}
          {tab === 'sheet' && (
            <div className="space-y-5">
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopySheet()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border bg-background hover:bg-muted text-xs font-medium cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={handlePrintSheet}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border bg-background hover:bg-muted text-xs font-medium cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print PDF
                </button>
              </div>

              <div className="prose prose-sm dark:prose-invert max-w-none leading-relaxed">
                <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
                  {pack.revisionSummary}
                </ReactMarkdown>
              </div>

              {pack.keyTakeaways.length > 0 && (
                <div className="pt-4 border-t border-border/60 space-y-2">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                    Key Exam Takeaways
                  </p>
                  <ul className="space-y-1.5 text-xs text-foreground list-disc pl-4">
                    {pack.keyTakeaways.map((t, i) => (
                      <li key={i}>{t}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* 2. Interactive Flashcards */}
          {tab === 'flashcards' && pack.flashcards.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs font-mono text-muted-foreground">
                <span>
                  CARD {String(cardIdx + 1).padStart(2, '0')} / {String(pack.flashcards.length).padStart(2, '0')}
                </span>
                <span>Click card to flip</span>
              </div>

              <button
                type="button"
                onClick={() => setFlipped((f) => !f)}
                className="w-full min-h-[200px] rounded-xl border border-border hover:border-[#D89A06] bg-background p-6 text-left flex flex-col justify-between transition-colors cursor-pointer"
              >
                <span className="text-[11px] font-mono uppercase tracking-wider text-[#D89A06]">
                  {flipped ? 'Answer' : 'Question'}
                </span>
                <p className="text-base font-medium text-foreground leading-relaxed my-4">
                  {flipped ? pack.flashcards[cardIdx]?.back : pack.flashcards[cardIdx]?.front}
                </p>
                <span className="text-[11px] text-muted-foreground">
                  {flipped ? 'Click to see question' : 'Click to reveal answer'}
                </span>
              </button>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  disabled={cardIdx === 0}
                  onClick={() => {
                    setCardIdx((i) => Math.max(0, i - 1));
                    setFlipped(false);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-border text-xs font-medium disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Previous
                </button>
                <button
                  type="button"
                  disabled={cardIdx >= pack.flashcards.length - 1}
                  onClick={() => {
                    setCardIdx((i) => Math.min(pack.flashcards.length - 1, i + 1));
                    setFlipped(false);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-border text-xs font-medium disabled:opacity-40 cursor-pointer"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* 3. Interactive Quiz */}
          {tab === 'quiz' && pack.quiz.length > 0 && (
            <div className="space-y-6">
              {answeredCount === pack.quiz.length && (
                <div className="flex items-center justify-between border-y border-border/60 py-3">
                  <div className="text-xs font-mono">
                    <span className="font-bold text-[#00004E] dark:text-[#D89A06]">
                      Score: {correctCount} / {pack.quiz.length} (
                      {Math.round((correctCount / pack.quiz.length) * 100)}%)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAnswers({})}
                    className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Retake
                  </button>
                </div>
              )}

              <div className="divide-y divide-border/60">
                {pack.quiz.map((q, qIdx) => {
                  const chosen = answers[qIdx];
                  const isAnswered = chosen !== undefined;
                  return (
                    <div key={qIdx} className="py-4 first:pt-0 space-y-3">
                      <p className="text-sm font-medium text-foreground">
                        <span className="font-mono text-xs text-muted-foreground mr-2">
                          Q{qIdx + 1}.
                        </span>
                        {q.question}
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {q.options.map((opt, oIdx) => {
                          const isSelected = chosen === oIdx;
                          const isCorrect = oIdx === q.correctIndex;
                          return (
                            <button
                              key={oIdx}
                              type="button"
                              disabled={isAnswered}
                              onClick={() =>
                                setAnswers((prev) => ({ ...prev, [qIdx]: oIdx }))
                              }
                              className={cn(
                                'rounded-lg border px-3 py-2 text-left text-xs transition-colors flex items-center justify-between gap-2',
                                !isAnswered && 'border-border hover:border-[#D89A06] cursor-pointer',
                                isAnswered && isCorrect && 'border-emerald-600/60 bg-emerald-500/10 text-foreground font-semibold',
                                isAnswered && isSelected && !isCorrect && 'border-[#A32D2D] bg-[#A32D2D]/10 text-foreground',
                                isAnswered && !isSelected && !isCorrect && 'border-border/50 text-muted-foreground opacity-70'
                              )}
                            >
                              <span>{opt}</span>
                              {isAnswered && isCorrect && (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              )}
                              {isAnswered && isSelected && !isCorrect && (
                                <XCircle className="w-3.5 h-3.5 text-[#A32D2D] shrink-0" />
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {isAnswered && (
                        <p className="text-xs text-muted-foreground leading-relaxed border-l-2 border-[#D89A06] pl-3">
                          {q.explanation}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
