'use client';

import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Loader2,
  ArrowRight,
  RotateCcw,
  Flame,
  AlertCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  getTodayDateKey,
  type DailyQuiz,
} from '../../../../shared/lib/dailyQuiz';

interface StoredDailyQuizState {
  dateKey: string;
  quiz: DailyQuiz;
  answers: Record<number, number>;
  completed: boolean;
}

const QUIZ_STORAGE_KEY = 'unistudy:daily-quiz:v1';
const STREAK_STORAGE_KEY = 'unistudy:daily-quiz-streak:v1';

interface StreakRecord {
  count: number;
  lastDateKey: string;
}

export function DailyAiQuizCard() {
  const todayKey = getTodayDateKey();
  const [quiz, setQuiz] = useState<DailyQuiz | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [streak, setStreak] = useState<number>(0);

  // Hydrate today's cached quiz + streak in 0ms
  useEffect(() => {
    try {
      const savedRaw = window.localStorage.getItem(QUIZ_STORAGE_KEY);
      if (savedRaw) {
        const saved = JSON.parse(savedRaw) as StoredDailyQuizState;
        if (saved?.dateKey === todayKey && saved?.quiz?.questions?.length) {
          setQuiz(saved.quiz);
          setAnswers(saved.answers || {});
        }
      }
      const streakRaw = window.localStorage.getItem(STREAK_STORAGE_KEY);
      if (streakRaw) {
        const s = JSON.parse(streakRaw) as StreakRecord;
        if (typeof s?.count === 'number') setStreak(s.count);
      }
    } catch {
      // Ignore storage read errors
    }
  }, [todayKey]);

  const persistState = (nextQuiz: DailyQuiz, nextAnswers: Record<number, number>, completed: boolean) => {
    try {
      const payload: StoredDailyQuizState = {
        dateKey: todayKey,
        quiz: nextQuiz,
        answers: nextAnswers,
        completed,
      };
      window.localStorage.setItem(QUIZ_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Best-effort cache
    }
  };

  const bumpStreakIfNeeded = () => {
    try {
      const raw = window.localStorage.getItem(STREAK_STORAGE_KEY);
      const prev: StreakRecord | null = raw ? JSON.parse(raw) : null;
      if (prev?.lastDateKey === todayKey) return;

      const yesterday = new Date();
      yesterday.setUTCDate(yesterday.getUTCDate() - 1);
      const yesterdayKey = getTodayDateKey(yesterday);
      const nextCount = prev?.lastDateKey === yesterdayKey ? prev.count + 1 : 1;

      window.localStorage.setItem(
        STREAK_STORAGE_KEY,
        JSON.stringify({ count: nextCount, lastDateKey: todayKey })
      );
      setStreak(nextCount);
    } catch {
      // ignore
    }
  };

  const handleStartOrLoad = async () => {
    setErrorMsg(null);
    if (quiz) {
      setIsOpen(true);
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMsg('You are offline. Reconnect once to load today’s 5-question quiz.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/ai/daily-quiz', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Could not load today’s Daily Quiz.');
      }
      if (data?.quiz?.questions?.length) {
        setQuiz(data.quiz);
        setAnswers({});
        setCurrentIdx(0);
        setIsOpen(true);
        persistState(data.quiz, {}, false);
      }
    } catch (err: any) {
      const msg = err?.message || 'Unable to generate Daily Quiz right now.';
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleAnswer = (optionIdx: number) => {
    if (!quiz || answers[currentIdx] !== undefined) return;
    const nextAnswers = { ...answers, [currentIdx]: optionIdx };
    setAnswers(nextAnswers);
    const allDone = Object.keys(nextAnswers).length === quiz.questions.length;
    persistState(quiz, nextAnswers, allDone);
    if (allDone) {
      bumpStreakIfNeeded();
    }
  };

  const totalQs = quiz?.questions.length || 5;
  const answeredCount = Object.keys(answers).length;
  const isCompleted = Boolean(quiz && answeredCount === totalQs);
  const correctCount = quiz
    ? quiz.questions.reduce((sum, q, i) => (answers[i] === q.correctIndex ? sum + 1 : sum), 0)
    : 0;

  const currentQuestion = quiz?.questions[currentIdx] || null;
  const currentChoice = answers[currentIdx];

  return (
    <section
      aria-label="Daily Recall Quiz"
      className="rounded-xl border border-border/80 bg-card p-5 space-y-4"
    >
      {/* Compact Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2 text-xs font-mono text-muted-foreground">
            <span className="font-semibold text-[#00004E] dark:text-[#D89A06]">DAILY QUIZ</span>
            <span>·</span>
            <span>{todayKey}</span>
            {streak > 0 && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                  <Flame className="w-3.5 h-3.5 text-[#D89A06]" />
                  {streak}-day streak
                </span>
              </>
            )}
          </div>
          <h2 className="text-base font-semibold text-foreground truncate">
            {quiz ? quiz.focusSummary : '5-Question Daily Recall'}
          </h2>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isCompleted && !isOpen && (
            <span className="text-xs font-mono font-semibold text-[#00004E] dark:text-[#D89A06] mr-1">
              {correctCount}/{totalQs} ({Math.round((correctCount / totalQs) * 100)}%)
            </span>
          )}
          <Button
            type="button"
            size="sm"
            disabled={loading}
            onClick={() => (isOpen ? setIsOpen(false) : void handleStartOrLoad())}
            className={cn(
              'h-8 px-3.5 text-xs font-semibold cursor-pointer',
              isOpen
                ? 'bg-muted text-foreground hover:bg-muted/80'
                : 'bg-[#00004E] text-white hover:bg-[#00003E] dark:bg-[#D89A06] dark:text-[#00004E] dark:hover:bg-[#C28905]'
            )}
          >
            {loading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                Preparing...
              </>
            ) : isOpen ? (
              'Collapse'
            ) : isCompleted ? (
              'Review Today’s Quiz'
            ) : quiz ? (
              `Continue (${answeredCount}/${totalQs})`
            ) : (
              <>
                Start Daily Quiz
                <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
              </>
            )}
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2 text-xs text-[#A32D2D] dark:text-red-400">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Interactive Single-Question Studio */}
      {isOpen && quiz && currentQuestion && (
        <div className="pt-4 border-t border-border/60 space-y-4">
          {/* Progress Strip */}
          <div className="flex items-center justify-between text-xs font-mono text-muted-foreground">
            <span>
              Q{currentIdx + 1} / {totalQs}
              {currentQuestion.courseCode ? ` · ${currentQuestion.courseCode}` : ''} · {currentQuestion.topic}
            </span>
            <span className="tabular-nums">
              {answeredCount}/{totalQs} answered
            </span>
          </div>

          <p className="text-sm font-medium text-foreground leading-relaxed">
            {currentQuestion.question}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {currentQuestion.options.map((opt, oIdx) => {
              const answered = currentChoice !== undefined;
              const isSelected = currentChoice === oIdx;
              const isCorrect = oIdx === currentQuestion.correctIndex;
              return (
                <button
                  key={oIdx}
                  type="button"
                  disabled={answered}
                  onClick={() => handleAnswer(oIdx)}
                  className={cn(
                    'rounded-lg border px-3 py-2.5 text-left text-xs transition-colors flex items-center justify-between gap-2',
                    !answered && 'border-border hover:border-[#D89A06] cursor-pointer',
                    answered && isCorrect && 'border-emerald-600/60 bg-emerald-500/10 text-foreground font-semibold',
                    answered && isSelected && !isCorrect && 'border-[#A32D2D] bg-[#A32D2D]/10 text-foreground',
                    answered && !isSelected && !isCorrect && 'border-border/50 text-muted-foreground opacity-70'
                  )}
                >
                  <span>{opt}</span>
                  {answered && isCorrect && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                  {answered && isSelected && !isCorrect && <XCircle className="w-3.5 h-3.5 text-[#A32D2D] shrink-0" />}
                </button>
              );
            })}
          </div>

          {currentChoice !== undefined && (
            <p className="text-xs text-muted-foreground leading-relaxed border-l-2 border-[#D89A06] pl-3">
              {currentQuestion.explanation}
            </p>
          )}

          {/* Footer Navigation */}
          <div className="flex items-center justify-between pt-2">
            <div className="flex items-center gap-1.5">
              {quiz.questions.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setCurrentIdx(i)}
                  className={cn(
                    'w-6 h-6 rounded-md font-mono text-[11px] font-semibold transition-colors cursor-pointer border',
                    i === currentIdx
                      ? 'border-[#D89A06] bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E]'
                      : answers[i] !== undefined
                        ? 'border-border bg-muted text-foreground'
                        : 'border-border/60 text-muted-foreground hover:text-foreground'
                  )}
                >
                  {i + 1}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {isCompleted && (
                <button
                  type="button"
                  onClick={() => {
                    setAnswers({});
                    setCurrentIdx(0);
                    persistState(quiz, {}, false);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer mr-2"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Retake
                </button>
              )}
              {currentIdx < totalQs - 1 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setCurrentIdx((i) => Math.min(totalQs - 1, i + 1))}
                  className="h-7 text-xs cursor-pointer"
                >
                  Next
                  <ArrowRight className="w-3.5 h-3.5 ml-1" />
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
