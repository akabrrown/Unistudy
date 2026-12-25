'use client';

/**
 * UniLecture Live — conversational mode.
 *
 * Professor Uni greets the student, helps them pick a lecture, loads the
 * deck context, then teaches conversationally over a realtime Gemini Live
 * session: the student can interrupt at any moment (server VAD barge-in),
 * ask questions by voice or text, and the tutor navigates slides via tool
 * calls while seeing each slide frame as it appears. Script narration mode
 * (the parent player) remains the cached/offline fallback.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Mic, MicOff, PhoneOff, Loader2, Send, ChevronLeft, ChevronRight,
  GraduationCap, MessageCircle, AlertTriangle, BookOpen,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { apiFetch } from '@/lib/api/client';
import { getOptimizedSlideUrl, isPlaceholderSlideUrl } from '@/lib/images';
import { GeminiLiveClient, type LiveToolCall } from '@/lib/live-lecture/geminiLiveClient';
import { LiveOrb } from '@/components/live-lecture/LiveOrb';
import type { LiveSlide } from './UniLectureLivePlayer';

interface LiveConversationPanelProps {
  lectureId: string;
  courseId?: string;
  slides: LiveSlide[];
  slideIndex: number;
  onSlideChange: (index: number) => void;
  courseLectures?: Array<{ id: string; title?: string }>;
  onLectureSwitch?: (lectureId: string) => void;
  courseName?: string | null;
  onExitToScript: () => void;
}

type LivePhase = 'idle' | 'connecting' | 'live' | 'ended' | 'error';

interface Caption {
  role: 'user' | 'model';
  text: string;
}

const LIVE_TOOLS = [
  {
    name: 'goto_slide',
    description: 'Navigate to a specific slide number (1-based) in the current lecture.',
    parameters: {
      type: 'OBJECT',
      properties: { slideNumber: { type: 'INTEGER', description: '1-based slide number' } },
      required: ['slideNumber'],
    },
  },
  {
    name: 'next_slide',
    description: 'Move to the next slide in the current lecture.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'previous_slide',
    description: 'Move to the previous slide in the current lecture.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'load_lecture',
    description: 'Load a lecture deck by its id (for example when the student chooses a different lecture). Returns the deck outline.',
    parameters: {
      type: 'OBJECT',
      properties: { lectureId: { type: 'STRING', description: 'Lecture id to load' } },
      required: ['lectureId'],
    },
  },
  {
    name: 'end_lecture',
    description: 'Wrap up the lesson: give a brief recap and key exam tips, then say goodbye.',
    parameters: { type: 'OBJECT', properties: {} },
  },
];

function slideTextFor(slide?: LiveSlide): string {
  const parts = [slide?.raw_text, slide?.explanation]
    .map((t) => String(t || '').trim())
    .filter((t) => t && t !== 'Explanation pending.' && t !== 'Text extraction failed.');
  return parts.join('\n');
}

function deckOutline(slides: LiveSlide[]): string {
  const lines = slides.map((slide, i) => {
    const excerpt = slideTextFor(slide).replace(/\s+/g, ' ').slice(0, 220);
    return `Slide ${i + 1}: ${excerpt || '(visual slide)'}`;
  });
  return lines.join('\n').slice(0, 12000);
}

function bufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function LiveConversationPanel({
  lectureId,
  courseId,
  slides,
  slideIndex,
  onSlideChange,
  courseLectures,
  onLectureSwitch,
  courseName,
  onExitToScript,
}: LiveConversationPanelProps) {
  const [phase, setPhase] = useState<LivePhase>('idle');
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [muted, setMuted] = useState(false);
  const [modelSpeaking, setModelSpeaking] = useState(false);
  const [typedText, setTypedText] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showPicker, setShowPicker] = useState(false);

  const clientRef = useRef<GeminiLiveClient | null>(null);
  const slidesRef = useRef(slides);
  const slideIndexRef = useRef(slideIndex);
  const lectureIdRef = useRef(lectureId);
  const startedAtRef = useRef<number | null>(null);
  const sessionActiveRef = useRef(false);
  const coveredRef = useRef<Set<number>>(new Set());
  const wrapRequestedRef = useRef(false);
  const reconnectingRef = useRef(false);
  const captionsScrollRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => { slidesRef.current = slides; }, [slides]);
  useEffect(() => { slideIndexRef.current = slideIndex; }, [slideIndex]);
  useEffect(() => { lectureIdRef.current = lectureId; }, [lectureId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clientRef.current?.disconnect();
      clientRef.current = null;
      // Best-effort session-end beacon so the backend single-session lock and
      // duration log don't linger when the panel closes mid-conversation.
      if (sessionActiveRef.current) {
        sessionActiveRef.current = false;
        void apiFetch('/ai/live-session/end', {
          method: 'POST',
          body: JSON.stringify({
            lectureId,
            durationSeconds: startedAtRef.current ? Math.round((Date.now() - startedAtRef.current) / 1000) : 0,
            slidesCovered: coveredRef.current.size,
          }),
        }).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = captionsScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [captions]);

  const pushSlideFrame = useCallback(async (idx: number) => {
    const client = clientRef.current;
    const slide = slidesRef.current[idx];
    if (!client?.isConnected || !slide?.image_url || isPlaceholderSlideUrl(slide.image_url)) return;
    try {
      const url = getOptimizedSlideUrl(String(slide.image_url));
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) return;
      const buffer = await res.arrayBuffer();
      if (buffer.byteLength > 0) {
        client.sendVideoFrame(bufferToBase64(buffer));
      }
    } catch {
      // Frame push is best-effort; slide text still grounds via tools.
    }
  }, []);

  // Push the visible slide frame whenever the deck position changes live.
  useEffect(() => {
    if (phase !== 'live') return;
    coveredRef.current.add(slideIndex + 1);
    void pushSlideFrame(slideIndex);
  }, [slideIndex, phase, pushSlideFrame]);

  const finishSession = useCallback(async () => {
    sessionActiveRef.current = false;
    wrapRequestedRef.current = false;
    const client = clientRef.current;
    clientRef.current = null;
    client?.disconnect();
    setModelSpeaking(false);
    setPhase('ended');
    try {
      await apiFetch('/ai/live-session/end', {
        method: 'POST',
        body: JSON.stringify({
          lectureId,
          durationSeconds: startedAtRef.current ? Math.round((Date.now() - startedAtRef.current) / 1000) : 0,
          slidesCovered: coveredRef.current.size,
        }),
      });
    } catch {
      // Logging is fire-and-forget.
    }
  }, [lectureId]);

  const executeTool = useCallback(async (call: LiveToolCall): Promise<Record<string, unknown>> => {
    const total = slidesRef.current.length;
    const navigateTo = (idx1Based: number) => {
      const idx = Math.max(0, Math.min(total - 1, idx1Based - 1));
      onSlideChange(idx);
      coveredRef.current.add(idx + 1);
      window.setTimeout(() => void pushSlideFrame(idx), 350);
      return idx;
    };
    switch (call.name) {
      case 'goto_slide': {
        const idx = navigateTo(Number(call.args.slideNumber || 1));
        return { ok: true, slide: idx + 1, total };
      }
      case 'next_slide': {
        const idx = navigateTo(slideIndexRef.current + 2);
        return { ok: true, slide: idx + 1, total };
      }
      case 'previous_slide': {
        const idx = navigateTo(slideIndexRef.current);
        return { ok: true, slide: idx + 1, total };
      }
      case 'load_lecture': {
        const targetId = String(call.args.lectureId || '');
        if (targetId && targetId !== lectureIdRef.current && onLectureSwitch) {
          onLectureSwitch(targetId);
          return { ok: true, switched: true, note: 'Lecture switched in the app; its slide frame will follow.' };
        }
        return { ok: true, outline: deckOutline(slidesRef.current) };
      }
      case 'end_lecture': {
        wrapRequestedRef.current = true;
        return { ok: true };
      }
      default:
        return { error: `unknown tool ${call.name}` };
    }
  }, [onSlideChange, onLectureSwitch, pushSlideFrame]);

  const startSession = useCallback(async (resume = false) => {
    setPhase('connecting');
    setErrorMessage(null);
    if (!resume) {
      setCaptions([]);
      coveredRef.current = new Set([slideIndexRef.current + 1]);
      startedAtRef.current = Date.now();
    }
    try {
      const data = await apiFetch('/ai/live-session', {
        method: 'POST',
        body: JSON.stringify({
          lectureId,
          courseContext: courseName || undefined,
          resume,
        }),
      });
      if (!data?.token) throw new Error('Live session could not be started on the server.');

      clientRef.current?.disconnect();
      const client = new GeminiLiveClient({
        onTranscript: (role, text) => {
          if (!mountedRef.current) return;
          setCaptions((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.role === role) {
              const next = [...prev];
              next[next.length - 1] = { role, text: last.text + text };
              return next.slice(-80);
            }
            return [...prev.slice(-79), { role, text }];
          });
        },
        onToolCall: executeTool,
        onInterrupted: () => setModelSpeaking(false),
        onModelAudio: () => setModelSpeaking(true),
        onTurnComplete: () => {
          setModelSpeaking(false);
          if (wrapRequestedRef.current) {
            void finishSession();
          }
        },
        onGoAway: () => {
          if (reconnectingRef.current) return;
          reconnectingRef.current = true;
          toast.info('Refreshing your live session…');
          window.setTimeout(() => {
            reconnectingRef.current = false;
            void startSession(true);
          }, 1200);
        },
        onClose: (code) => {
          if (!mountedRef.current) return;
          if (code !== 1000 && phaseRef.current === 'live') {
            setErrorMessage('The live connection closed unexpectedly.');
            setPhase('error');
          }
        },
      });
      clientRef.current = client;
      await client.connect({
        token: data.token,
        model: data.model || 'gemini-live-1',
        voiceName: data.voiceName || 'Charon',
        systemInstruction: String(data.systemInstruction || ''),
        tools: LIVE_TOOLS,
      });
      await client.startMic();
      client.setMuted(muted);
      client.sendText(
        resume
          ? 'Hello Professor Uni, we were just speaking — please continue teaching from where we left off.'
          : 'Hello Professor Uni, I\'m ready to start. Please greet me and ask how you can help today.'
      );
      void pushSlideFrame(slideIndexRef.current);
      sessionActiveRef.current = true;
      if (mountedRef.current) setPhase('live');
    } catch (err: any) {
      clientRef.current?.disconnect();
      clientRef.current = null;
      if (!mountedRef.current) return;
      const msg = String(err?.message || '');
      setErrorMessage(
        /quota|credits/i.test(msg)
          ? 'Live conversation credits are exhausted for now. Script narration still works.'
          : /live_token_failed|tts_upstream_failed/i.test(msg)
            ? 'The AI provider rejected the server API key. Update GEMINI_API_KEY on the backend host (Render env), then retry. Script narration still works.'
            : /not configured|404|not found/i.test(msg)
              ? 'Live conversation is not deployed on the server yet. Script narration still works.'
              : msg || 'Live session could not be started.'
      );
      setPhase('error');
    }
  }, [lectureId, courseName, muted, executeTool, finishSession, pushSlideFrame]);

  const phaseRef = useRef(phase);
  useEffect(() => { phaseRef.current = phase; }, [phase]);

  const sendTyped = () => {
    const text = typedText.trim();
    if (!text) return;
    setTypedText('');
    clientRef.current?.sendText(text);
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    clientRef.current?.setMuted(next);
  };

  const requestWrap = () => {
    wrapRequestedRef.current = true;
    clientRef.current?.sendText(
      'Let\'s wrap up: give a brief recap of what we covered and the key exam tips, then say goodbye.'
    );
  };

  if (phase === 'idle') {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-[#D89A06]/40 bg-[#00004E]/[0.04] dark:bg-[#D89A06]/[0.06] p-5 text-center">
        <LiveOrb state="idle" />
        <div className="min-w-0 space-y-1.5">
          <p className="text-base font-bold text-foreground">Talk to Professor Uni — live</p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            A real-time voice conversation: he'll greet you, help you pick a lecture, read all the
            slides, and teach you with questions — interrupt him anytime just by speaking.
          </p>
          <div className="flex flex-wrap justify-center gap-1.5 pt-1">
            <span className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground">Hands-free voice</span>
            <span className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground">Sees every slide</span>
            <span className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground">Ask anytime</span>
          </div>
          {courseLectures && courseLectures.length > 1 && onLectureSwitch && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowPicker((v) => !v)}
                className="text-xs font-semibold text-[#8a6104] dark:text-[#D89A06] hover:underline"
              >
                {showPicker ? 'Hide lecture list' : 'Choose a different lecture…'}
              </button>
              {showPicker && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {courseLectures.map((lec) => (
                    <button
                      key={lec.id}
                      type="button"
                      onClick={() => onLectureSwitch(lec.id)}
                      className={cn(
                        'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                        lec.id === lectureId
                          ? 'border-[#D89A06] bg-[#D89A06]/15 text-foreground'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {lec.title || 'Untitled lecture'}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => void startSession(false)}
          className="inline-flex h-12 w-full max-w-xs items-center justify-center gap-2 rounded-2xl bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-5 text-sm font-bold shadow-sm hover:opacity-90 transition-opacity"
        >
          <Mic size={17} /> Start conversation
        </button>
      </div>
    );
  }

  if (phase === 'error') {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4">
        <AlertTriangle size={18} className="shrink-0 text-rose-600 dark:text-rose-400" />
        <p className="min-w-0 flex-1 text-sm text-rose-700 dark:text-rose-300">{errorMessage || 'Live conversation is unavailable right now.'}</p>
        <button
          type="button"
          onClick={() => void startSession(false)}
          className="inline-flex h-9 items-center rounded-lg bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3 text-xs font-bold hover:opacity-90"
        >
          Retry
        </button>
        <button
          type="button"
          onClick={onExitToScript}
          className="inline-flex h-9 items-center rounded-lg border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted"
        >
          Use Script mode
        </button>
      </div>
    );
  }

  if (phase === 'ended') {
    return (
      <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-3">
        <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300">Lesson complete — great work.</p>
        <p className="text-sm text-muted-foreground">
          Lock it in while it's fresh: regenerate flashcards from this lecture or drill your exam areas.
        </p>
        <div className="flex flex-wrap gap-2">
          {courseId && (
            <Link
              href={`/dashboard/courses/${courseId}/flashcards`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3 text-xs font-bold hover:opacity-90"
            >
              <BookOpen size={14} /> Open flashcards
            </Link>
          )}
          <Link
            href="/dashboard/exam-areas"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted"
          >
            <GraduationCap size={14} /> Exam areas
          </Link>
          <button
            type="button"
            onClick={() => void startSession(false)}
            className="inline-flex h-9 items-center rounded-lg border border-[#D89A06] text-[#8a6104] dark:text-[#D89A06] px-3 text-xs font-bold hover:bg-[#D89A06]/10"
          >
            New conversation
          </button>
        </div>
      </div>
    );
  }

  const orbState = phase === 'connecting' ? 'thinking' : modelSpeaking ? 'speaking' : muted ? 'idle' : 'listening';

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="shrink-0 space-y-1">
        <LiveOrb state={orbState} />
        <div className="text-center">
          <p className="text-sm font-bold text-foreground">Professor Uni</p>
          <p className="text-xs text-muted-foreground">
            {phase === 'connecting'
              ? 'Connecting…'
              : modelSpeaking
                ? 'Speaking — interrupt anytime'
                : muted
                  ? 'Microphone muted'
                  : 'Listening — speak anytime'}{' '}
            · Slide {slideIndex + 1} of {slides.length}
          </p>
        </div>
      </div>

      <div
        ref={captionsScrollRef}
        className="min-h-[170px] flex-1 overflow-y-auto rounded-2xl border border-border bg-muted/30 p-3 space-y-2 scroll-smooth"
        aria-live="polite"
      >
        {captions.length === 0 ? (
          <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 size={14} className="animate-spin" /> Professor Uni is getting ready…
          </p>
        ) : (
          captions.map((caption, i) => (
            <div key={i} className={cn('flex', caption.role === 'user' ? 'justify-end' : 'justify-start')}>
              <div
                className={cn(
                  'max-w-[88%] rounded-2xl px-3 py-2 text-sm leading-relaxed',
                  caption.role === 'user'
                    ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E] rounded-br-md'
                    : 'bg-background border border-border text-foreground rounded-bl-md'
                )}
              >
                <p className="text-[10px] font-bold uppercase tracking-wide opacity-70">
                  {caption.role === 'user' ? 'You' : 'Professor Uni'}
                </p>
                <p>{caption.text}</p>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="shrink-0 space-y-2">
        <div className="flex items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => onSlideChange(Math.max(0, slideIndex - 1))}
            disabled={slideIndex === 0}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-border text-foreground disabled:opacity-40 hover:bg-muted transition-colors"
            title="Previous slide"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            onClick={toggleMute}
            className={cn(
              'inline-flex h-12 w-12 items-center justify-center rounded-full shadow-sm transition-colors',
              muted
                ? 'bg-[#D89A06] text-[#00004E]'
                : 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E] hover:opacity-90'
            )}
            title={muted ? 'Unmute microphone' : 'Mute microphone'}
          >
            {muted ? <MicOff size={19} /> : <Mic size={19} />}
          </button>
          <button
            type="button"
            onClick={() => onSlideChange(Math.min(slides.length - 1, slideIndex + 1))}
            disabled={slideIndex + 1 >= slides.length}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-border text-foreground disabled:opacity-40 hover:bg-muted transition-colors"
            title="Next slide"
          >
            <ChevronRight size={16} />
          </button>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={requestWrap}
            disabled={phase !== 'live'}
            className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-border px-3 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-40 transition-colors"
          >
            <GraduationCap size={14} /> Wrap up
          </button>
          <button
            type="button"
            onClick={() => void finishSession()}
            className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-500/50 text-rose-600 dark:text-rose-400 px-3 text-xs font-semibold hover:bg-rose-500/10 transition-colors"
          >
            <PhoneOff size={14} /> End lesson
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={typedText}
          onChange={(e) => setTypedText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const text = typedText.trim();
              if (text) {
                setTypedText('');
                clientRef.current?.sendText(text);
              }
            }
          }}
          placeholder="Or type your question here…"
          className="h-10 min-w-0 flex-1 basis-48 rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-[#D89A06]"
        />
        <button
          type="button"
          onClick={() => {
            const text = typedText.trim();
            if (text) {
              setTypedText('');
              clientRef.current?.sendText(text);
            }
          }}
          disabled={!typedText.trim() || phase !== 'live'}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3.5 text-xs font-bold disabled:opacity-50"
        >
          <Send size={14} /> Send
        </button>
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <MessageCircle size={12} /> Just talk to interrupt — no button needed
        </span>
      </div>
    </div>
  );
}
