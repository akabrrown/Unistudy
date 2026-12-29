'use client';

/**
 * UniLecture Live, conversational mode.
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
import type { LiveSlide, LiveSpotlightRegion, WhiteboardStrokeInput } from './UniLectureLivePlayer';

interface LiveConversationPanelProps {
  lectureId: string;
  courseId?: string;
  slides: LiveSlide[];
  slideIndex: number;
  onSlideChange: (index: number) => void;
  courseLectures?: Array<{ id: string; title?: string }>;
  onLectureSwitch?: (lectureId: string) => void;
  courseName?: string | null;
  outlineContext?: string | null;
  onExitToScript: () => void;
  onSpotlightRegion?: (region: LiveSpotlightRegion) => void;
  onDrawStroke?: (stroke: WhiteboardStrokeInput) => void;
  onClearWhiteboard?: (slideIndex?: number) => void;
  whiteboardCount?: number;
}

type LivePhase = 'idle' | 'connecting' | 'live' | 'ended' | 'error';

interface Caption {
  role: 'user' | 'model';
  text: string;
  at: number;
  slideIndex: number;
}

type SlideControlMode = 'ai' | 'ask' | 'manual';
type UnderstandingRating = 'got' | 'not_sure' | 'lost';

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
  {
    name: 'spotlight_region',
    description: 'Highlight a region of the current slide (percentages of slide width/height, 0-100) so the student looks at the exact element you are discussing.',
    parameters: {
      type: 'OBJECT',
      properties: {
        x: { type: 'NUMBER', description: 'Left edge as percentage of slide width (0-100)' },
        y: { type: 'NUMBER', description: 'Top edge as percentage of slide height (0-100)' },
        width: { type: 'NUMBER', description: 'Region width as percentage of slide width' },
        height: { type: 'NUMBER', description: 'Region height as percentage of slide height' },
        label: { type: 'STRING', description: 'Short label shown on the highlight' },
      },
      required: ['x', 'y', 'width', 'height'],
    },
  },
  {
    name: 'draw_stroke',
    description: 'Draw a freehand stroke on the slide whiteboard (points as percentages 0-100 of slide width/height), for example an arrow or a sketch step.',
    parameters: {
      type: 'OBJECT',
      properties: {
        points: {
          type: 'ARRAY',
          description: 'Ordered points of the stroke',
          items: {
            type: 'OBJECT',
            properties: {
              x: { type: 'NUMBER', description: 'X percentage 0-100' },
              y: { type: 'NUMBER', description: 'Y percentage 0-100' },
            },
            required: ['x', 'y'],
          },
        },
        label: { type: 'STRING', description: 'Short label written at the end of the stroke' },
      },
      required: ['points'],
    },
  },
  {
    name: 'clear_whiteboard',
    description: 'Erase all whiteboard strokes on the current slide.',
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

function tokenizeWords(text: string): Set<string> {
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3)
  );
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const w of a) if (b.has(w)) intersection++;
  const union = new Set([...a, ...b]).size;
  return union ? intersection / union : 0;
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
  outlineContext,
  onExitToScript,
  onSpotlightRegion,
  onDrawStroke,
  onClearWhiteboard,
  whiteboardCount = 0,
}: LiveConversationPanelProps) {
  const [phase, setPhase] = useState<LivePhase>('idle');
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [muted, setMuted] = useState(false);
  const [modelSpeaking, setModelSpeaking] = useState(false);
  const [typedText, setTypedText] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [slideControl, setSlideControl] = useState<SlideControlMode>('ask');
  const [pendingNav, setPendingNav] = useState<{ targetIdx: number; label: string } | null>(null);
  const [understanding, setUnderstanding] = useState<UnderstandingRating | null>(null);
  const [whyDepth, setWhyDepth] = useState(0);
  const [examinerOn, setExaminerOn] = useState(false);
  const [attentionPrompt, setAttentionPrompt] = useState(false);
  const [replayQuery, setReplayQuery] = useState('');
  const [packData, setPackData] = useState<any | null>(null);
  const [packLoading, setPackLoading] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(true);

  const clientRef = useRef<GeminiLiveClient | null>(null);
  const slidesRef = useRef(slides);
  const slideIndexRef = useRef(slideIndex);
  const lectureIdRef = useRef(lectureId);
  const startedAtRef = useRef<number | null>(null);
  const sessionActiveRef = useRef(false);
  const coveredRef = useRef<Set<number>>(new Set());
  const slideControlRef = useRef<SlideControlMode>('ask');
  const pendingResolveRef = useRef<((allow: boolean) => void) | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const ratingsRef = useRef<UnderstandingRating[]>([]);
  const whyDepthRef = useRef(0);
  const userTurnBufferRef = useRef('');
  const prevUserTurnRef = useRef('');
  const callbacksRef = useRef({ onSpotlightRegion, onDrawStroke, onClearWhiteboard });
  const modelSpeakingRef = useRef(false);

  useEffect(() => {
    callbacksRef.current = { onSpotlightRegion, onDrawStroke, onClearWhiteboard };
  }, [onSpotlightRegion, onDrawStroke, onClearWhiteboard]);
  useEffect(() => { modelSpeakingRef.current = modelSpeaking; }, [modelSpeaking]);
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
    whyDepthRef.current = 0;
    setWhyDepth(0);
    clientRef.current?.sendContext(
      `Student is now on slide ${slideIndex + 1} of ${slidesRef.current.length}.`
    );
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

  const touchActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
    setAttentionPrompt(false);
  }, []);

  const logKnowledge = useCallback(async (
    eventType: 'understanding' | 'checkpoint' | 'attention' | 'teach_back' | 'depth',
    payload: { topic?: string; score?: number; metadata?: Record<string, unknown> }
  ) => {
    try {
      await apiFetch('/ai/live-knowledge/event', {
        method: 'POST',
        body: JSON.stringify({
          eventType,
          lectureId,
          slideNumber: slideIndexRef.current + 1,
          topic: payload.topic,
          score: payload.score,
          metadata: payload.metadata || {},
        }),
      });
    } catch {
      // Fire-and-forget memory logging.
    }
  }, [lectureId]);

  const resolvePendingNav = (allow: boolean) => {
    const resolve = pendingResolveRef.current;
    pendingResolveRef.current = null;
    setPendingNav(null);
    resolve?.(allow);
  };

  const setSlideControlMode = (mode: SlideControlMode) => {
    setSlideControl(mode);
    slideControlRef.current = mode;
    if (pendingResolveRef.current) {
      const resolve = pendingResolveRef.current;
      pendingResolveRef.current = null;
      setPendingNav(null);
      resolve(false);
    }
    touchActivity();
    clientRef.current?.sendContext(
      mode === 'ai'
        ? 'Slide control mode: AI drives. You may navigate slides with tools when teaching moves on.'
        : mode === 'ask'
          ? 'Slide control mode: ask first. Before navigating, the app will ask the student to confirm.'
          : 'Slide control mode: MANUAL. The student drives navigation, do not call navigation tools; stay on the slide the student is viewing.'
    );
  };

  const executeTool = useCallback(async (call: LiveToolCall): Promise<Record<string, unknown>> => {
    const total = slidesRef.current.length;
    const navigateTo = (idx1Based: number) => {
      const idx = Math.max(0, Math.min(total - 1, idx1Based - 1));
      onSlideChange(idx);
      coveredRef.current.add(idx + 1);
      window.setTimeout(() => void pushSlideFrame(idx), 350);
      return idx;
    };
    const clampNum = (v: unknown, min: number, max: number, fallback: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };
    const requestNavigation = async (targetIdx0: number, label: string): Promise<boolean> => {
      const mode = slideControlRef.current;
      if (mode === 'manual') return false;
      if (mode === 'ai') return true;
      return await new Promise<boolean>((resolve) => {
        pendingResolveRef.current = resolve;
        setPendingNav({ targetIdx: targetIdx0, label });
        window.setTimeout(() => {
          if (pendingResolveRef.current === resolve) {
            pendingResolveRef.current = null;
            setPendingNav(null);
            resolve(false);
          }
        }, 12000);
      });
    };
    const blocked = {
      ok: false,
      error: 'Navigation not approved. The student controls slides right now, stay on the current slide and keep teaching it.',
    };
    const targetSlideIdx = () =>
      call.args.slideNumber
        ? Math.max(0, Math.round(clampNum(call.args.slideNumber, 1, Math.max(1, total), slideIndexRef.current + 1)) - 1)
        : slideIndexRef.current;

    switch (call.name) {
      case 'goto_slide': {
        const target = Math.round(clampNum(call.args.slideNumber, 1, Math.max(1, total), 1));
        if (!(await requestNavigation(target - 1, `Slide ${target}`))) return blocked;
        const idx = navigateTo(target);
        return { ok: true, slide: idx + 1, total };
      }
      case 'next_slide': {
        const target = slideIndexRef.current + 2;
        if (!(await requestNavigation(target - 1, `Slide ${target}`))) return blocked;
        const idx = navigateTo(target);
        return { ok: true, slide: idx + 1, total };
      }
      case 'previous_slide': {
        const target = Math.max(1, slideIndexRef.current);
        if (!(await requestNavigation(target - 1, `Slide ${target}`))) return blocked;
        const idx = navigateTo(target);
        return { ok: true, slide: idx + 1, total };
      }
      case 'load_lecture': {
        const targetId = String(call.args.lectureId || '');
        if (targetId && targetId !== lectureIdRef.current) {
          const title = courseLectures?.find((l) => l.id === targetId)?.title;
          if (!(await requestNavigation(slideIndexRef.current, title || 'the other lecture'))) return blocked;
          onLectureSwitch?.(targetId);
          return { ok: true, switched: true, note: 'Lecture switched in the app; its slide frame will follow.' };
        }
        return { ok: true, outline: deckOutline(slidesRef.current) };
      }
      case 'spotlight_region': {
        const slideIdx = targetSlideIdx();
        callbacksRef.current.onSpotlightRegion?.({
          x: clampNum(call.args.x, 0, 96, 10),
          y: clampNum(call.args.y, 0, 96, 10),
          width: clampNum(call.args.width, 4, 100, 30),
          height: clampNum(call.args.height, 4, 100, 30),
          label: call.args.label ? String(call.args.label).slice(0, 80) : undefined,
          slideIndex: slideIdx,
        });
        return { ok: true, highlighted: true, slide: slideIdx + 1 };
      }
      case 'draw_stroke': {
        const rawPoints = Array.isArray(call.args.points) ? call.args.points : [];
        const points = rawPoints
          .slice(0, 40)
          .map((p: any) => ({ x: clampNum(p?.x, 0, 100, 0), y: clampNum(p?.y, 0, 100, 0) }))
          .filter((p, i, arr) => i === 0 || p.x !== arr[i - 1].x || p.y !== arr[i - 1].y);
        if (points.length < 2) return { error: 'draw_stroke needs at least 2 points' };
        const slideIdx = targetSlideIdx();
        callbacksRef.current.onDrawStroke?.({
          points,
          label: call.args.label ? String(call.args.label).slice(0, 80) : undefined,
          slideIndex: slideIdx,
        });
        return { ok: true, points: points.length, slide: slideIdx + 1 };
      }
      case 'clear_whiteboard': {
        callbacksRef.current.onClearWhiteboard?.(targetSlideIdx());
        return { ok: true, cleared: true };
      }
      case 'end_lecture': {
        wrapRequestedRef.current = true;
        return { ok: true };
      }
      default:
        return { error: `unknown tool ${call.name}` };
    }
  }, [onSlideChange, onLectureSwitch, pushSlideFrame, courseLectures]);

  const startSession = useCallback(async (resume = false) => {
    setPhase('connecting');
    setErrorMessage(null);
    if (!resume) {
      setCaptions([]);
      coveredRef.current = new Set([slideIndexRef.current + 1]);
      startedAtRef.current = Date.now();
      lastActivityRef.current = Date.now();
    }
    try {
      const isUuid = (v?: string) => Boolean(v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v));
      const data = await apiFetch('/ai/live-session', {
        method: 'POST',
        body: JSON.stringify({
          lectureId: isUuid(lectureId) ? lectureId : undefined,
          courseId: isUuid(courseId) ? courseId : undefined,
          courseContext: courseName || undefined,
          outlineContext: outlineContext || undefined,
          resume,
        }),
      });
      if (!data?.token) throw new Error('Live session could not be started on the server.');

      clientRef.current?.disconnect();
      const client = new GeminiLiveClient({
        onTranscript: (role, text) => {
          if (!mountedRef.current) return;
          touchActivity();
          if (role === 'user') {
            userTurnBufferRef.current += text;
          } else if (userTurnBufferRef.current.trim()) {
            // Model started responding: detect a repeated question and ask
            // for a different explanation instead of repeating itself.
            const current = tokenizeWords(userTurnBufferRef.current);
            const prev = tokenizeWords(prevUserTurnRef.current);
            if (prev.size >= 4 && jaccardSimilarity(current, prev) > 0.65) {
              clientRef.current?.sendText('[Student repeated a similar question. Explain the same idea differently with a concrete example or analogy, briefly, then continue.]');
            }
            prevUserTurnRef.current = userTurnBufferRef.current;
            userTurnBufferRef.current = '';
          }
          setCaptions((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.role === role) {
              const next = [...prev];
              next[next.length - 1] = { ...last, text: last.text + text };
              return next.slice(-80);
            }
            return [...prev.slice(-79), { role, text, at: Date.now(), slideIndex: slideIndexRef.current + 1 }];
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
      client.sendContext(
        `Context: this lecture has ${slidesRef.current.length} slides. The student is currently on slide ${slideIndexRef.current + 1}. Slide control mode: ${
          slideControlRef.current === 'ai'
            ? 'AI drives navigation'
            : slideControlRef.current === 'ask'
              ? 'navigation needs student confirmation'
              : 'manual, student drives navigation'
        }.`
      );
      client.sendText(
        resume
          ? 'Hello Professor Uni, we were just speaking, please continue teaching from where we left off.'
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

  // Attention-aware pacing: 30s of no student activity while live prompts a
  // gentle check-in instead of letting the lesson drift unattended.
  useEffect(() => {
    if (phase !== 'live') return;
    const id = window.setInterval(() => {
      if (phaseRef.current !== 'live' || modelSpeakingRef.current) return;
      if (Date.now() - lastActivityRef.current > 30000) setAttentionPrompt(true);
    }, 5000);
    return () => window.clearInterval(id);
  }, [phase]);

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

  const fmtElapsed = (at: number) => {
    if (!startedAtRef.current) return '0:00';
    const s = Math.max(0, Math.floor((at - startedAtRef.current) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  const sendInstruction = (text: string) => {
    touchActivity();
    clientRef.current?.sendText(text);
  };

  const rateUnderstanding = (rating: UnderstandingRating) => {
    touchActivity();
    setUnderstanding(rating);
    ratingsRef.current = [...ratingsRef.current.slice(-2), rating];
    const score = rating === 'got' ? 1 : rating === 'not_sure' ? 0 : -1;
    void logKnowledge('understanding', {
      score,
      topic: `Slide ${slideIndexRef.current + 1}`,
      metadata: { rating },
    });
    if (rating !== 'got') {
      sendInstruction(
        `[Understanding check: ${rating === 'lost' ? 'I am lost' : 'I am not sure'}] Please slow down, rebuild this idea more simply with an analogy or example, then check my understanding again.`
      );
      const negatives = ratingsRef.current.filter((r) => r !== 'got').length;
      if (negatives >= 2) {
        void logKnowledge('attention', {
          score: -0.5,
          topic: `Slide ${slideIndexRef.current + 1}`,
          metadata: { signal: 'repeated_not_sure' },
        });
      }
    }
  };

  const handleWhy = () => {
    const next = Math.min(4, whyDepthRef.current + 1);
    whyDepthRef.current = next;
    setWhyDepth(next);
    sendInstruction(
      `[Why stack level ${next}] Go one level deeper on why that is true, underlying reason, mechanism, first principle, then exam implication. Keep it spoken and brief.`
    );
  };

  const toggleExaminer = () => {
    const next = !examinerOn;
    setExaminerOn(next);
    sendInstruction(
      next
        ? '[Examiner mode ON] From now on, ask me exam-style questions one at a time based on the current slide and common past-paper patterns. Wait for my answer, then mark it strictly but fairly before the next question.'
        : '[Examiner mode OFF] Return to normal teaching and continue from the current slide.'
    );
  };

  const generateLessonPack = async () => {
    setPackLoading(true);
    setPackError(null);
    try {
      const data = await apiFetch('/ai/live-lesson-pack', {
        method: 'POST',
        body: JSON.stringify({
          captions: captions.map((c) => ({ role: c.role, text: c.text })),
          slides: slidesRef.current.map((s, i) => ({
            slideNumber: i + 1,
            text: slideTextFor(s).slice(0, 2000),
          })),
          courseContext: courseName || undefined,
        }),
      });
      if (!data?.pack) throw new Error('pack_failed');
      setPackData(data.pack);
    } catch {
      setPackError('Could not generate the study pack right now. Try again in a moment.');
    } finally {
      setPackLoading(false);
    }
  };

  const downloadPack = () => {
    if (!packData) return;
    const lines: string[] = ['# UniLecture Live: Study Pack', ''];
    if (packData.summary) lines.push('## Summary', String(packData.summary), '');
    if (packData.keyPoints?.length) {
      lines.push('## Key Points', ...packData.keyPoints.map((k: string) => `- ${k}`), '');
    }
    if (packData.examTips?.length) {
      lines.push('## Exam Tips', ...packData.examTips.map((k: string) => `- ${k}`), '');
    }
    if (packData.practiceQuestions?.length) {
      lines.push('## Practice Questions');
      for (const q of packData.practiceQuestions) {
        lines.push(`\n**Q:** ${q.question}`, `**A:** ${q.answer}`);
      }
      lines.push('');
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'unilecture-lesson-pack.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  if (phase === 'idle') {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-[#D89A06]/40 bg-[#00004E]/[0.04] dark:bg-[#D89A06]/[0.06] p-5 text-center">
        <LiveOrb state="idle" />
        <div className="min-w-0 space-y-1.5">
          <p className="text-base font-bold text-foreground">Talk to Professor Uni, live</p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            A real-time voice conversation: he'll greet you, help you pick a lecture, read all the
            slides, and teach you with questions. Interrupt him anytime just by speaking.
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

  const filteredCaptions = captions.filter(
    (c) => !replayQuery.trim() || c.text.toLowerCase().includes(replayQuery.trim().toLowerCase())
  );

  if (phase === 'ended') {
    return (
      <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-3">
        <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300">Lesson complete. Great work.</p>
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

        <div className="space-y-2 border-t border-emerald-600/20 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-40 flex-1 text-sm font-bold text-foreground">Study pack from this lesson</p>
            <button
              type="button"
              disabled={packLoading}
              onClick={() => void generateLessonPack()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3 text-xs font-bold disabled:opacity-50 hover:opacity-90"
            >
              {packLoading ? <Loader2 size={14} className="animate-spin" /> : <BookOpen size={14} />}
              {packData ? 'Regenerate' : 'Generate study pack'}
            </button>
            {packData && (
              <button
                type="button"
                onClick={downloadPack}
                className="inline-flex h-9 items-center rounded-lg border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted"
              >
                Download notes
              </button>
            )}
          </div>
          {packError && <p className="text-sm text-rose-600 dark:text-rose-400">{packError}</p>}
          {packData && (
            <div className="space-y-2.5 text-sm leading-relaxed text-foreground">
              {packData.summary && <p>{packData.summary}</p>}
              {packData.keyPoints?.length > 0 && (
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[#00004E] dark:text-[#D89A06]">Key points</p>
                  <ul className="ml-5 list-disc space-y-1">
                    {packData.keyPoints.map((point: string, i: number) => (
                      <li key={i}>{point}</li>
                    ))}
                  </ul>
                </div>
              )}
              {packData.examTips?.length > 0 && (
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[#8a6104] dark:text-[#D89A06]">Exam tips</p>
                  <ul className="ml-5 list-disc space-y-1">
                    {packData.examTips.map((tip: string, i: number) => (
                      <li key={i}>{tip}</li>
                    ))}
                  </ul>
                </div>
              )}
              {packData.practiceQuestions?.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[#00004E] dark:text-[#D89A06]">Practice questions</p>
                  {packData.practiceQuestions.map((q: any, i: number) => (
                    <div key={i} className="rounded-lg border border-border bg-background/70 p-3">
                      <p className="font-medium">{q.question}</p>
                      <p className="mt-1 text-muted-foreground"><span className="font-bold text-foreground">Answer: </span>{q.answer}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="space-y-2 border-t border-emerald-600/20 pt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-foreground">Replay moments</p>
            <button
              type="button"
              onClick={() => setShowTranscript((v) => !v)}
              className={cn(
                'inline-flex h-8 items-center rounded-full px-3 text-[11px] font-bold transition-colors',
                showTranscript
                  ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E]'
                  : 'border border-border bg-background text-foreground hover:bg-muted'
              )}
              aria-pressed={showTranscript}
            >
              {showTranscript ? 'Hide text' : 'Show text'}
            </button>
          </div>
          {showTranscript && (<>
          <input
            value={replayQuery}
            onChange={(e) => setReplayQuery(e.target.value)}
            placeholder="Search what was said..."
            className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-[#D89A06]"
          />
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {filteredCaptions.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {captions.length ? 'No matches for that search.' : 'No transcript captured this session.'}
              </p>
            ) : (
              filteredCaptions.map((c, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onSlideChange(Math.max(0, c.slideIndex - 1))}
                  className="w-full rounded-lg border border-border bg-background/70 px-3 py-2 text-left hover:border-[#D89A06] transition-colors"
                  title="Jump to this slide"
                >
                  <span className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                    <span>{c.role === 'user' ? 'You' : 'Professor Uni'} · Slide {c.slideIndex}</span>
                    <span className="tabular-nums">{fmtElapsed(c.at)}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-sm text-foreground">{c.text}</span>
                </button>
              ))
            )}
          </div>
          </>)}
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
              ? 'Connecting...'
              : modelSpeaking
                ? 'Speaking. Interrupt anytime'
                : muted
                  ? 'Microphone muted'
                  : 'Listening. Speak anytime'}{' '}
            · Slide {slideIndex + 1} of {slides.length}
          </p>
        </div>
      </div>

      {/* Slide control mode */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Slides</span>
        {([['ai', 'AI drives'], ['ask', 'Ask me'], ['manual', 'I drive']] as const).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            onClick={() => setSlideControlMode(mode)}
            className={cn(
              'rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors',
              slideControl === mode
                ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E]'
                : 'border border-border text-muted-foreground hover:text-foreground'
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {pendingNav && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#D89A06]/50 bg-[#D89A06]/10 px-3.5 py-2.5">
          <p className="min-w-0 flex-1 basis-48 text-sm font-medium text-foreground">
            Professor Uni wants to move to <strong>{pendingNav.label}</strong>.
          </p>
          <button
            type="button"
            onClick={() => resolvePendingNav(true)}
            className="inline-flex h-9 items-center rounded-lg bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3 text-xs font-bold hover:opacity-90"
          >
            Move
          </button>
          <button
            type="button"
            onClick={() => resolvePendingNav(false)}
            className="inline-flex h-9 items-center rounded-lg border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted"
          >
            Stay here
          </button>
        </div>
      )}

      {/* Understanding meter */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">How is this landing?</span>
        <button
          type="button"
          onClick={() => rateUnderstanding('got')}
          className={cn('rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors', understanding === 'got' ? 'bg-emerald-600 text-white' : 'border border-emerald-600/50 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10')}
        >
          Got it
        </button>
        <button
          type="button"
          onClick={() => rateUnderstanding('not_sure')}
          className={cn('rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors', understanding === 'not_sure' ? 'bg-[#D89A06] text-[#00004E]' : 'border border-[#D89A06]/60 text-[#8a6104] dark:text-[#D89A06] hover:bg-[#D89A06]/10')}
        >
          Not sure
        </button>
        <button
          type="button"
          onClick={() => rateUnderstanding('lost')}
          className={cn('rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors', understanding === 'lost' ? 'bg-rose-600 text-white' : 'border border-rose-500/50 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10')}
        >
          Lost
        </button>
      </div>

      {/* Quick teaching actions */}
      <div className="flex gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button type="button" onClick={handleWhy} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors">
          Why?{whyDepth > 0 ? ` ×${whyDepth}` : ''}
        </button>
        <button
          type="button"
          onClick={() => {
            void logKnowledge('teach_back', { topic: `Slide ${slideIndexRef.current + 1}` });
            sendInstruction('[Teach-back] Ask me one teach-back question about the most recent concept so I can explain it back in my own words. Wait for my answer.');
          }}
          className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
        >
          Teach back
        </button>
        <button type="button" onClick={() => sendInstruction('[Adjustment: simpler] Explain the current concept more simply with an everyday analogy, then continue.')} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors">
          Simpler
        </button>
        <button type="button" onClick={() => sendInstruction('[Adjustment: deeper] Go deeper on the current concept: mechanisms, trade-offs, and edge cases.')} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors">
          Deeper
        </button>
        <button type="button" onClick={() => sendInstruction('[Adjustment: faster] Speed up: be concise and focus only on the highest-yield exam points.')} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors">
          Faster
        </button>
        <button
          type="button"
          onClick={toggleExaminer}
          className={cn(
            'inline-flex h-9 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-bold transition-colors',
            examinerOn ? 'bg-[#D89A06] text-[#00004E]' : 'border border-border bg-background text-foreground hover:bg-muted'
          )}
        >
          <GraduationCap size={13} /> Examiner {examinerOn ? 'on' : 'off'}
        </button>
        <button type="button" onClick={() => sendInstruction('Highlight the most important element on this slide with spotlight_region, then explain it.')} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-[#D89A06]/60 bg-[#D89A06]/10 px-3 text-xs font-semibold text-[#8a6104] dark:text-[#D89A06] hover:bg-[#D89A06]/20 transition-colors">
          Spotlight key point
        </button>
        {whiteboardCount > 0 && (
          <button type="button" onClick={() => onClearWhiteboard?.(slideIndexRef.current)} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors">
            Clear board
          </button>
        )}
      </div>

      {attentionPrompt && phase === 'live' && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5">
          <p className="min-w-0 flex-1 basis-48 text-sm font-medium text-foreground">Still with me?</p>
          <button type="button" onClick={touchActivity} className="inline-flex h-9 items-center rounded-lg bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3 text-xs font-bold hover:opacity-90">
            I&apos;m here
          </button>
          <button type="button" onClick={() => sendInstruction('[Student check-in] Please explain the current concept differently, with a fresh analogy or concrete example.')} className="inline-flex h-9 items-center rounded-lg border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted">
            Explain differently
          </button>
          <button type="button" onClick={() => sendInstruction('[Student check-in] Give me a 20-second mental reset with a memorable anchor for the current slide, then gently continue.')} className="inline-flex h-9 items-center rounded-lg border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted">
            Quick break
          </button>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Live transcript</p>
          <button
            type="button"
            onClick={() => setShowTranscript((v) => !v)}
            className={cn(
              'inline-flex h-8 items-center rounded-full px-3 text-[11px] font-bold transition-colors',
              showTranscript
                ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E]'
                : 'border border-border bg-background text-foreground hover:bg-muted'
            )}
            aria-pressed={showTranscript}
            aria-label={showTranscript ? 'Hide live transcript' : 'Show live transcript'}
            title={showTranscript ? 'Hide text conversation' : 'Show text conversation'}
          >
            {showTranscript ? 'Hide text' : 'Show text'}
          </button>
        </div>

        {showTranscript ? (
          <div
            ref={captionsScrollRef}
            className="min-h-[170px] max-h-[320px] flex-1 overflow-y-auto rounded-2xl border border-border bg-muted/30 p-3 space-y-2 scroll-smooth"
            aria-live="polite"
          >
            {captions.length === 0 ? (
              <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 size={14} className="animate-spin" /> Professor Uni is getting ready...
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
        ) : (
          <div className="rounded-2xl border border-dashed border-border bg-muted/20 px-3 py-3 text-xs text-muted-foreground">
            Text conversation hidden. Audio is still live.
          </div>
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
          <MessageCircle size={12} /> Just talk to interrupt. No button needed
        </span>
      </div>
    </div>
  );
}
