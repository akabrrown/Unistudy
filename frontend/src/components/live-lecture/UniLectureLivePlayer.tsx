'use client';

/**
 * UniLecture Live player.
 *
 * Plays a generated Professor Uni narration script per slide via TTS
 * (ElevenLabs when configured server-side, browser speechSynthesis
 * fallback), pauses for push-to-talk questions and voice micro-checkpoints
 * between slides, then resumes and auto-advances. Narration scripts are
 * cached per slide in Dexie so replays are instant and cost no quota.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play, Pause, Square, Mic, X, ChevronLeft, ChevronRight, Check,
  GraduationCap, Loader2, FileText, Radio, FastForward,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { apiFetch, apiFetchRaw } from '@/lib/api/client';
import { db } from '@/lib/db';
import { getOptimizedSlideUrl, isPlaceholderSlideUrl } from '@/lib/images';
import { useSpeechInput } from '@/components/chat/useSpeechInput';
import { LiveLectureSpeech, type SpeechChunkInput } from '@/lib/live-lecture/ttsEngine';
import dynamic from 'next/dynamic';

const LiveConversationPanel = dynamic(
  () => import('@/components/live-lecture/LiveConversationPanel').then((m) => m.LiveConversationPanel),
  { ssr: false, loading: () => <div className="p-4 text-sm text-muted-foreground">Loading live conversation...</div> }
);
import {
  splitNarrationSegments,
  parseNarrationPayload,
  type NarrationScript,
  type MicCheckpoint,
} from '../../../../shared/lib/lectureNarrator';

export interface LiveSlide {
  id?: string;
  slide_number?: number;
  image_url?: string | null;
  raw_text?: string | null;
  explanation?: string | null;
}

export interface LiveSpotlightRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
  slideIndex: number;
}

export interface WhiteboardStrokeInput {
  points: Array<{ x: number; y: number }>;
  label?: string;
  slideIndex: number;
}

interface UniLectureLivePlayerProps {
  lectureId: string;
  courseId?: string;
  slides: LiveSlide[];
  slideIndex: number;
  onSlideChange: (index: number) => void;
  courseLectures?: Array<{ id: string; title?: string }>;
  onLectureSwitch?: (lectureId: string) => void;
  courseName?: string | null;
  outlineContext?: string | null;
  onClose: () => void;
  onSpotlightRegion?: (region: LiveSpotlightRegion) => void;
  onDrawStroke?: (stroke: WhiteboardStrokeInput) => void;
  onClearWhiteboard?: (slideIndex?: number) => void;
  whiteboardCount?: number;
}

type PlayerState =
  | 'idle' | 'loading' | 'speaking' | 'paused'
  | 'asking' | 'answering'
  | 'checkpoint-loading' | 'checkpoint' | 'checkpoint-grading'
  | 'done' | 'error';

const RATES = [0.9, 1, 1.1, 1.25];
const STAGE_LABELS: Record<string, string> = {
  hook: 'The Hook',
  deep_dive: 'Deep Dive',
  takeaway: 'Exam Takeaway',
};

function slideTextFor(slide?: LiveSlide): string {
  const parts = [slide?.raw_text, slide?.explanation]
    .map((t) => String(t || '').trim())
    .filter((t) => t && t !== 'Explanation pending.' && t !== 'Text extraction failed.');
  return parts.join('\n');
}

export function UniLectureLivePlayer({
  lectureId,
  courseId,
  slides,
  slideIndex,
  onSlideChange,
  courseLectures,
  onLectureSwitch,
  courseName,
  outlineContext,
  onClose,
  onSpotlightRegion,
  onDrawStroke,
  onClearWhiteboard,
  whiteboardCount = 0,
}: UniLectureLivePlayerProps) {
  const [liveMode, setLiveMode] = useState<'script' | 'live'>('script');
  const [state, setState] = useState<PlayerState>('idle');
  const [script, setScript] = useState<NarrationScript | null>(null);
  const [activeChunk, setActiveChunk] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(true);
  const [checkpointsEnabled, setCheckpointsEnabled] = useState(true);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const autoAdvanceRef = useRef(true);
  const [rateIdx, setRateIdx] = useState(1);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceURI, setVoiceURI] = useState<string>('');
  const [askText, setAskText] = useState('');
  const [interimText, setInterimText] = useState('');
  const [askAnswer, setAskAnswer] = useState<string | null>(null);
  const [checkpoint, setCheckpoint] = useState<MicCheckpoint | null>(null);
  const [checkpointAnswer, setCheckpointAnswer] = useState('');
  const [speechMode, setSpeechMode] = useState<string | null>(null);
  const [voiceMode, setVoiceMode] = useState<'recognition' | 'recorder'>('recognition');
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);

  const engineRef = useRef<LiveLectureSpeech | null>(null);
  const runTokenRef = useRef(0);
  const stateRef = useRef<PlayerState>('idle');
  const slideIndexRef = useRef(slideIndex);
  const activeChunkRef = useRef(0);
  const chunksRef = useRef<SpeechChunkInput[]>([]);
  const startedAtRef = useRef<number | null>(null);
  const prefetchingRef = useRef<Set<string>>(new Set());
  const speechTargetRef = useRef<'ask' | 'checkpoint'>('ask');
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaChunksRef = useRef<Blob[]>([]);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const suppressTranscribeRef = useRef(false);
  const speechInputRef = useRef<{ stop: () => void } | null>(null);
  const prevSlideIndexRef = useRef(slideIndex);
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);
  const segmentRefs = useRef<Array<HTMLDivElement | null>>([]);

  if (!engineRef.current && typeof window !== 'undefined') {
    engineRef.current = new LiveLectureSpeech();
  }

  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => { slideIndexRef.current = slideIndex; }, [slideIndex]);
  useEffect(() => { activeChunkRef.current = activeChunk; }, [activeChunk]);

  // Voice list (browser TTS).
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const load = () => {
      const all = window.speechSynthesis.getVoices();
      setVoices(all.filter((v) => v.lang?.toLowerCase().startsWith('en')));
    };
    load();
    window.speechSynthesis.addEventListener?.('voiceschanged', load);
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', load);
  }, []);

  const slideKeyAt = useCallback((idx: number) => {
    const slide = slides[idx];
    return String(slide?.id || `${lectureId}-${idx}`);
  }, [slides, lectureId]);

  const cacheKeyAt = useCallback((idx: number) => `${lectureId}:${slideKeyAt(idx)}`, [lectureId, slideKeyAt]);

  const isUuid = useCallback((val: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val), []);

  const logSession = useCallback(async (completedSlides: number, finished: boolean) => {
    if (!isUuid(lectureId)) return;
    try {
      await apiFetch('/ai/live-lecture/session', {
        method: 'POST',
        body: JSON.stringify({
          lectureId,
          slideNumber: slideIndexRef.current + 1,
          completedSlides,
          durationSeconds: startedAtRef.current ? Math.round((Date.now() - startedAtRef.current) / 1000) : 0,
          finished,
        }),
      });
    } catch {
      // Fire-and-forget: logging tables may not be deployed yet.
    }
  }, [lectureId, isUuid]);

  const loadNarration = useCallback(async (idx: number): Promise<NarrationScript> => {
    const cacheKey = cacheKeyAt(idx);
    try {
      const cached = await db.lecture_narrations.get(cacheKey);
      if (cached?.scriptJson) {
        const parsed = parseNarrationPayload(cached.scriptJson);
        if (parsed) return parsed;
      }
    } catch {
      // Cache read is best-effort.
    }
    const slide = slides[idx];
    const imageUrl = slide?.image_url && !isPlaceholderSlideUrl(slide.image_url)
      ? getOptimizedSlideUrl(String(slide.image_url))
      : undefined;
    const payload = JSON.stringify({
      slideText: slideTextFor(slide),
      imageUrl,
      slideNumber: idx + 1,
      totalSlides: slides.length,
      courseContext: courseName || undefined,
      courseId: courseId && isUuid(courseId) ? courseId : undefined,
      outlineContext: outlineContext || undefined,
      previousContext: idx > 0 ? slideTextFor(slides[idx - 1]).slice(0, 1500) : undefined,
    });
    let data: any;
    let lastErr: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        data = await apiFetch('/ai/narrate-slide', { method: 'POST', body: payload });
        lastErr = null;
        break;
      } catch (err: any) {
        lastErr = err;
        // Patient backoff when a generation burst (play + prefetch) trips a limiter.
        const isRateLimited = /429|too many|rate[ _-]?limit/i.test(String(err?.message || ''));
        if (!isRateLimited || attempt === 2) throw err;
        await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 2500 : 6000));
      }
    }
    if (lastErr) throw lastErr;
    const parsed = parseNarrationPayload(JSON.stringify(data?.script ?? {}));
    if (!parsed) throw new Error('Narration could not be generated for this slide.');
    try {
      await db.lecture_narrations.put({
        cacheKey,
        lectureId,
        slideKey: slideKeyAt(idx),
        scriptJson: JSON.stringify(data.script),
        provider: data?.provider || null,
        updatedAt: Date.now(),
      });
    } catch {
      // Cache write is best-effort.
    }
    return parsed;
  }, [cacheKeyAt, slides, lectureId, slideKeyAt, courseName, courseId, outlineContext, isUuid]);

  const prefetchNext = useCallback((idx: number) => {
    const next = idx + 1;
    if (next >= slides.length) return;
    const key = cacheKeyAt(next);
    if (prefetchingRef.current.has(key)) return;
    prefetchingRef.current.add(key);
    loadNarration(next)
      .catch(() => {})
      .finally(() => prefetchingRef.current.delete(key));
  }, [slides.length, cacheKeyAt, loadNarration]);

  const advanceFrom = useCallback(async (idx: number, token: number, playNext: boolean) => {
    // Session logging happens once at start and once at completion, logging
    // per slide would burn the per-user request budget during a lecture.
    if (idx + 1 >= slides.length) {
      setState('done');
      void logSession(slides.length, true);
      toast.success('Lecture complete. Great work. Review the exam tips in the transcript.');
      return;
    }
    if (!autoAdvanceRef.current) {
      onSlideChange(idx + 1);
      setScript(null);
      setState('idle');
      return;
    }
    onSlideChange(idx + 1);
    if (playNext) {
      // playSlide is defined below via ref indirection to avoid hook ordering issues.
      playSlideRef.current?.(idx + 1, 0);
    }
    void token;
  }, [slides.length, onSlideChange, logSession]);

  const runCheckpoint = useCallback(async (idx: number, token: number) => {
    setState('checkpoint-loading');
    setCheckpoint(null);
    setCheckpointAnswer('');
    try {
      const slide = slides[idx];
      const data = await apiFetch('/ai/narrate-checkpoint', {
        method: 'POST',
        body: JSON.stringify({
          slideText: slideTextFor(slide),
          imageUrl: slide?.image_url && !isPlaceholderSlideUrl(slide.image_url) ? getOptimizedSlideUrl(String(slide.image_url)) : undefined,
          courseContext: courseName || undefined,
          courseId: courseId && isUuid(courseId) ? courseId : undefined,
          outlineContext: outlineContext || undefined,
          slideNumber: idx + 1,
          nextSlideNumber: idx + 2,
        }),
      });
      if (runTokenRef.current !== token) return;
      const cp: MicCheckpoint | null = data?.checkpoint?.question
        ? { question: data.checkpoint.question, acceptedAnswers: data.checkpoint.acceptedAnswers || [] }
        : null;
      if (!cp) throw new Error('no checkpoint');
      setCheckpoint(cp);
      setState('checkpoint');
    } catch {
      if (runTokenRef.current !== token) return;
      // Checkpoint generation is enrichment: never block the lecture on it.
      void advanceFrom(idx, token, true);
    }
  }, [slides, courseName, courseId, outlineContext, isUuid, advanceFrom]);

  const playSlide = useCallback(async (idx: number, fromChunk = 0) => {
    const token = ++runTokenRef.current;
    if (startedAtRef.current === null) {
      startedAtRef.current = Date.now();
      void logSession(0, false);
    }
    setState('loading');
    setErrorMessage(null);
    setAskAnswer(null);
    let loaded: NarrationScript;
    try {
      loaded = await loadNarration(idx);
    } catch (err: any) {
      if (runTokenRef.current !== token) return;
      setErrorMessage(err?.message || 'Narration failed to load.');
      setState('error');
      return;
    }
    if (runTokenRef.current !== token) return;
    setScript(loaded);
    const chunks = splitNarrationSegments(loaded);
    chunksRef.current = chunks;
    setActiveChunk(fromChunk);
    activeChunkRef.current = fromChunk;
    prefetchNext(idx);
    setState('speaking');
    const engine = engineRef.current;
    if (!engine) {
      setState('error');
      setErrorMessage('Speech is not available in this browser.');
      return;
    }
    const result = await engine.speakChunks(chunks.slice(fromChunk), {
      rate: RATES[rateIdx],
      voiceURI: voiceURI || null,
      onChunkStart: (j) => {
        if (runTokenRef.current === token) setActiveChunk(fromChunk + j);
      },
    });
    setSpeechMode(engine.mode);
    if (runTokenRef.current !== token || result === 'cancelled') return;
    if (checkpointsEnabled) {
      await runCheckpoint(idx, token);
    } else {
      await advanceFrom(idx, token, true);
    }
  }, [loadNarration, prefetchNext, rateIdx, voiceURI, checkpointsEnabled, runCheckpoint, advanceFrom, logSession]);

  const playSlideRef = useRef(playSlide);
  useEffect(() => { playSlideRef.current = playSlide; }, [playSlide]);

  const stopPlayback = useCallback((announceIdle = true) => {
    runTokenRef.current += 1;
    engineRef.current?.stop();
    speechInput.stop();
    if (announceIdle) setState('idle');
  }, []); // speechInput referenced below via closure hoisting workaround

  const pausePlayback = useCallback(() => {
    runTokenRef.current += 1;
    engineRef.current?.stop();
    setState('paused');
  }, []);

  const answerCurrentQuestion = useCallback(async (questionText: string) => {
    const idx = slideIndexRef.current;
    const token = ++runTokenRef.current;
    setState('answering');
    setAskAnswer(null);
    try {
      const slide = slides[idx];
      const data = await apiFetch('/ai/narrate-ask', {
        method: 'POST',
        body: JSON.stringify({
          question: questionText,
          slideText: slideTextFor(slide),
          imageUrl: slide?.image_url && !isPlaceholderSlideUrl(slide.image_url) ? getOptimizedSlideUrl(String(slide.image_url)) : undefined,
          courseContext: courseName || undefined,
          slideNumber: idx + 1,
        }),
      });
      if (runTokenRef.current !== token) return;
      const answer = String(data?.answer || '').trim();
      setAskAnswer(answer || 'I could not generate an answer for that just now.');
      const engine = engineRef.current;
      if (engine && answer) {
        await engine.speakText(answer, { rate: RATES[rateIdx], voiceURI: voiceURI || null });
      }
      if (runTokenRef.current !== token) return;
      setState('paused');
    } catch {
      if (runTokenRef.current !== token) return;
      setAskAnswer('Sorry, I could not answer that right now. Tap resume to continue the lecture.');
      setState('paused');
    }
  }, [slides, courseName, rateIdx, voiceURI]);

  const handleSpeechRecognitionError = (message: string) => {
    setInterimText('');
    const m = String(message || '');
    // Order matters: 'service-not-allowed' CONTAINS 'not-allowed', so the
    // speech-service check must run before the permission check or every
    // service failure is misreported as a permission problem.
    if (/service-not-allowed|network/i.test(m)) {
      // Chrome's recognition service is unreachable (common on filtered
      // networks): fall back to record-and-transcribe automatically.
      setVoiceMode('recorder');
      toast.error('Browser voice service is unavailable on this network. Switched to recording mode. Tap Record and speak.');
      return;
    }
    if (/audio-capture/i.test(m)) {
      toast.error('No microphone detected. Connect a mic or type instead.');
      return;
    }
    if (/blocked|not-allowed/i.test(m)) {
      toast.error('Microphone permission was blocked. Tap the lock/tune icon in the address bar → Site settings → Microphone → Allow, then reload. Or type instead.');
      return;
    }
    toast.error(m || 'Voice input failed. Type your question instead.');
  };

  const transcribeAudio = async (blob: Blob, target: 'ask' | 'checkpoint') => {
    setTranscribing(true);
    try {
      const form = new FormData();
      const ext = blob.type.includes('mp4') ? 'mp4' : blob.type.includes('ogg') ? 'ogg' : 'webm';
      form.append('audio', blob, `question.${ext}`);
      // apiFetchRaw resolves the access token via the server cookie bridge
      // (browser getSession() is empty under httpOnly SSR cookies) and keeps
      // the multipart Content-Type intact for multer.
      const res = await apiFetchRaw('/ai/transcribe', { method: 'POST', body: form });
      const data = await res.json().catch(() => null);
      const text = String(data?.text || '').trim();
      if (!text) {
        toast.error('Could not hear any speech in that recording. Try again or type.');
        return;
      }
      if (target === 'checkpoint') {
        setCheckpointAnswer(text);
      } else {
        setAskText(text);
        void answerCurrentQuestion(text);
      }
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (/not configured|transcription_not_configured/i.test(msg)) {
        toast.error('Voice transcription is not configured on the server yet. Type your question instead.');
      } else if (/not found|404/i.test(msg)) {
        toast.error('Voice service is not deployed yet. Type your question instead.');
      } else if (/401|unauthorized|invalid or expired/i.test(msg)) {
        toast.error('Your session expired. Sign in again, or type your question.');
      } else {
        toast.error('Recording could not be transcribed. Type your question instead.');
      }
    } finally {
      setTranscribing(false);
    }
  };

  const toggleRecording = async (target: 'ask' | 'checkpoint') => {
    speechTargetRef.current = target;
    if (recording) {
      mediaRecorderRef.current?.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(
        (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)
      );
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      mediaChunksRef.current = [];
      mediaStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) mediaChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        setRecording(false);
        if (suppressTranscribeRef.current) {
          suppressTranscribeRef.current = false;
          mediaChunksRef.current = [];
          return;
        }
        const blob = new Blob(mediaChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        mediaChunksRef.current = [];
        if (blob.size > 0) void transcribeAudio(blob, target);
      };
      recorder.start(250);
      setRecording(true);
    } catch (err: any) {
      if (err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError') {
        toast.error('No microphone detected. Connect a mic or type instead.');
      } else if (err?.name === 'NotReadableError') {
        toast.error('Your microphone is busy in another app. Close it there, then try again, or type.');
      } else {
        toast.error('Microphone permission was blocked. Tap the lock/tune icon in the address bar → Site settings → Microphone → Allow, then reload. Or type instead.');
      }
    }
  };

  const speechInput = useSpeechInput({
    onFinalText: (text) => {
      // Stop immediately: continuous recognition would otherwise re-hear the
      // spoken answer/checkpoint feedback and re-submit garbage.
      speechInputRef.current?.stop();
      setInterimText('');
      const q = text.trim();
      if (!q) return;
      if (speechTargetRef.current === 'checkpoint') {
        setCheckpointAnswer(q);
        return;
      }
      setAskText(q);
      void answerCurrentQuestion(q);
    },
    onInterim: (text) => setInterimText(text),
    onError: handleSpeechRecognitionError,
  });

  useEffect(() => {
    speechInputRef.current = speechInput;
  }, [speechInput]);

  // Restart-safe recognition start: stop any prior instance and give it a
  // beat to release before starting again (the hook silently no-ops while a
  // previous recognition is still tearing down, that read as a dead button).
  const startRecognition = (target: 'ask' | 'checkpoint') => {
    speechTargetRef.current = target;
    speechInput.stop();
    window.setTimeout(() => speechInput.start(), 180);
  };

  // No browser speech recognition (e.g. Firefox): record-and-transcribe is the voice path.
  useEffect(() => {
    if (!speechInput.isSupported) setVoiceMode('recorder');
  }, [speechInput.isSupported]);

  // External slide changes (thumbnail clicks) while live: follow along.
  useEffect(() => {
    if (slideIndex === prevSlideIndexRef.current) return;
    const wasPlaying = ['speaking', 'loading', 'checkpoint', 'checkpoint-loading'].includes(stateRef.current);
    prevSlideIndexRef.current = slideIndex;
    if (wasPlaying) {
      runTokenRef.current += 1;
      engineRef.current?.stop();
      void playSlideRef.current?.(slideIndex, 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slideIndex]);

  // Teardown on unmount.
  useEffect(() => {
    return () => {
      runTokenRef.current += 1;
      engineRef.current?.stop();
      suppressTranscribeRef.current = true;
      try { mediaRecorderRef.current?.stop(); } catch { /* already stopped */ }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Keep the active transcript segment visible without scrolling the page.
  useEffect(() => {
    if (!showTranscript || state !== 'speaking') return;
    const container = transcriptScrollRef.current;
    const el = segmentRefs.current[activeChunk];
    if (container && el) {
      container.scrollTo({
        top: el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2,
        behavior: 'smooth',
      });
    }
  }, [activeChunk, showTranscript, state]);

  const submitCheckpointAnswer = async (answerOverride?: string) => {
    speechInputRef.current?.stop();
    setInterimText('');
    const cp = checkpoint;
    if (!cp) return;
    const idx = slideIndexRef.current;
    const token = ++runTokenRef.current;
    const answer = (answerOverride ?? checkpointAnswer).trim();
    setState('checkpoint-grading');
    let passed = false;
    try {
      const data = await apiFetch('/ai/narrate-grade', {
        method: 'POST',
        body: JSON.stringify({
          question: cp.question,
          acceptedAnswers: cp.acceptedAnswers,
          userAnswer: answer,
        }),
      });
      passed = Boolean(data?.passed);
    } catch {
      passed = false;
    }
    try {
      await apiFetch('/ai/live-lecture/checkpoint', {
        method: 'POST',
        body: JSON.stringify({
          lectureId,
          slideNumber: idx + 1,
          question: cp.question,
          userAnswer: answer,
          passed,
        }),
      });
    } catch {
      // Fire-and-forget logging.
    }
    if (runTokenRef.current !== token) return;
    const feedback = passed
      ? 'Spot on. That is exactly right.'
      : 'Not quite. Review that point on this slide, then we move on.';
    const engine = engineRef.current;
    if (engine) {
      await engine.speakText(feedback, { rate: RATES[rateIdx], voiceURI: voiceURI || null });
    }
    if (runTokenRef.current !== token) return;
    setCheckpoint(null);
    await advanceFrom(idx, token, true);
  };

  const currentSlide = slides[slideIndex];
  const isActive = ['loading', 'speaking', 'answering', 'checkpoint-loading', 'checkpoint-grading'].includes(state);
  const chunks = chunksRef.current;
  const progressPct = slides.length
    ? Math.min(100, ((slideIndex + (chunks.length ? activeChunk / chunks.length : 0)) / slides.length) * 100)
    : 0;

  const statusInfo = (() => {
    switch (state) {
      case 'loading': return { label: 'Preparing narration…', dot: 'bg-[#D89A06] animate-pulse' };
      case 'speaking': return { label: 'Narrating', dot: 'bg-emerald-500 animate-pulse' };
      case 'paused': return { label: 'Paused', dot: 'bg-muted-foreground' };
      case 'asking': return { label: recording ? 'Recording…' : speechInput.isListening ? 'Listening…' : 'Ask', dot: 'bg-[#D89A06] animate-pulse' };
      case 'answering': return { label: 'Answering…', dot: 'bg-[#D89A06] animate-pulse' };
      case 'checkpoint-loading': return { label: 'Preparing checkpoint…', dot: 'bg-[#D89A06] animate-pulse' };
      case 'checkpoint': return { label: 'Checkpoint', dot: 'bg-[#00004E] dark:bg-[#D89A06]' };
      case 'checkpoint-grading': return { label: 'Grading…', dot: 'bg-[#D89A06] animate-pulse' };
      case 'done': return { label: 'Complete', dot: 'bg-emerald-500' };
      case 'error': return { label: 'Error', dot: 'bg-rose-500' };
      default: return { label: 'Ready', dot: 'bg-muted-foreground' };
    }
  })();

  const currentSegment = script?.segments[activeChunk] || null;
  const estimatedMinutes = Math.max(1, Math.round((slides.length * 75) / 60));
  const isIdleHero = state === 'idle' && !script;

  return (
    <section
      aria-label="UniLecture Live player"
      className="flex w-full shrink-0 min-h-0 flex-col border-t border-[#00004E]/15 bg-card dark:border-[#D89A06]/40 md:h-auto md:w-[400px] md:border-l md:border-t-0"
    >
      <div className="flex max-h-[62vh] min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 md:max-h-none">
      {/* Header row */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E]">
          <Radio size={17} />
        </span>
        <div className="min-w-0 flex-1 basis-44">
          <p className="text-sm font-bold text-foreground leading-tight">UniLecture Live</p>
          <p className="text-[11px] text-muted-foreground leading-tight truncate">
            Slide {slideIndex + 1} of {slides.length}
            {speechMode ? ` · ${speechMode === 'elevenlabs' ? 'Studio voice' : 'Device voice'}` : ''}
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-foreground">
          <span className={cn('h-2 w-2 rounded-full', statusInfo.dot)} />
          {statusInfo.label}
        </span>
        <div className="inline-flex rounded-full border border-border bg-muted/50 p-0.5" role="tablist" aria-label="Lecture mode">
          <button
            type="button"
            role="tab"
            aria-selected={liveMode === 'script'}
            onClick={() => setLiveMode('script')}
            className={cn(
              'rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors',
              liveMode === 'script' ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E]' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            Script
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={liveMode === 'live'}
            onClick={() => { stopPlayback(); setLiveMode('live'); }}
            className={cn(
              'rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors',
              liveMode === 'live' ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E]' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            Live conversation
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {liveMode === 'script' && (
            <button
              type="button"
              onClick={() => {
                const next = !autoAdvance;
                setAutoAdvance(next);
                autoAdvanceRef.current = next;
              }}
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                autoAdvance
                  ? 'border-[#D89A06] text-[#8a6104] dark:text-[#D89A06] bg-[#D89A06]/10'
                  : 'border-border text-muted-foreground hover:text-foreground'
              )}
              title="Automatically move to the next slide after narration (Script mode)"
            >
              <FastForward size={13} /> Auto-advance {autoAdvance ? 'on' : 'off'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setCheckpointsEnabled((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
              checkpointsEnabled
                ? 'border-[#D89A06] text-[#8a6104] dark:text-[#D89A06] bg-[#D89A06]/10'
                : 'border-border text-muted-foreground hover:text-foreground'
            )}
            title="Toggle voice checkpoints between slides"
          >
            <GraduationCap size={13} /> Checkpoints {checkpointsEnabled ? 'on' : 'off'}
          </button>
          <button
            type="button"
            onClick={() => setShowTranscript((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
              showTranscript ? 'border-[#00004E] text-[#00004E] dark:text-[#D89A06] dark:border-[#D89A06]' : 'border-border text-muted-foreground hover:text-foreground'
            )}
            title="Toggle transcript"
          >
            <FileText size={13} /> Transcript
          </button>
          <button
            type="button"
            onClick={() => { stopPlayback(); onClose(); }}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            title="Close UniLecture Live"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Progress: one segment per slide (single bar for very long decks) */}
      {slides.length > 0 && slides.length <= 80 ? (
        <div className="flex gap-1" aria-hidden="true">
          {slides.map((_, i) => (
            <span
              key={i}
              className={cn(
                'h-1.5 flex-1 rounded-full transition-colors',
                i < slideIndex
                  ? 'bg-[#00004E] dark:bg-[#D89A06]'
                  : i === slideIndex
                    ? 'bg-[#D89A06]'
                    : 'bg-muted'
              )}
            />
          ))}
        </div>
      ) : (
        <div className="h-1.5 rounded-full bg-muted overflow-hidden">
          <div
            className="h-full bg-[#D89A06] transition-all duration-500"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      )}

      {liveMode === 'live' ? (
        <LiveConversationPanel
          lectureId={lectureId}
          courseId={courseId}
          slides={slides}
          slideIndex={slideIndex}
          onSlideChange={onSlideChange}
          courseLectures={courseLectures}
          onLectureSwitch={onLectureSwitch}
          courseName={courseName}
          outlineContext={outlineContext}
          onExitToScript={() => setLiveMode('script')}
          onSpotlightRegion={onSpotlightRegion}
          onDrawStroke={onDrawStroke}
          onClearWhiteboard={onClearWhiteboard}
          whiteboardCount={whiteboardCount}
        />
      ) : isIdleHero ? (
        <div className="grid items-center gap-3 rounded-2xl border border-[#D89A06]/40 bg-[#00004E]/[0.04] dark:bg-[#D89A06]/[0.06] p-4 min-[480px]:grid-cols-[1fr_auto]">
          <div className="min-w-0 space-y-1.5">
            <p className="text-base font-bold text-foreground">Listen to this lecture, narrated live</p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Professor Uni explains each slide in plain words, walks through code and diagrams,
              and asks a quick voice checkpoint before moving on. Ask questions by voice at any time.
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <span className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground">{slides.length} slides</span>
              <span className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground">~{estimatedMinutes} min</span>
              <span className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground">{checkpointsEnabled ? 'Checkpoints on' : 'Checkpoints off'}</span>
              <span className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground">Voice: {voiceMode === 'recorder' ? 'Recording mode' : 'Auto'}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void playSlide(slideIndex, 0)}
            className="inline-flex h-11 w-full min-[480px]:w-auto items-center justify-center gap-2 rounded-xl bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-5 text-sm font-bold shadow-sm hover:opacity-90 transition-opacity"
          >
            <Play size={17} className="fill-current" /> Start narration
          </button>
        </div>
      ) : (
      <>
      {/* Now narrating teleprompter */}
      {script && currentSegment && (
        <div className="rounded-2xl border border-border bg-background p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={cn(
                'rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide',
                currentSegment.stage === 'hook' && 'bg-[#D89A06] text-[#00004E]',
                currentSegment.stage === 'deep_dive' && 'bg-[#00004E] text-white dark:bg-white/15 dark:text-foreground',
                currentSegment.stage === 'takeaway' && 'border border-[#D89A06] text-[#8a6104] dark:text-[#D89A06]'
              )}
            >
              {STAGE_LABELS[currentSegment.stage] || currentSegment.stage}
            </span>
            <span className="text-[11px] text-muted-foreground">
              Now narrating · Slide {slideIndex + 1} of {slides.length}
            </span>
          </div>
          <p className="min-h-[3.25rem] text-base sm:text-lg leading-relaxed text-foreground">
            {currentSegment.text.replace(/<[^>]*>/g, ' ')}
          </p>
          {script.examTip && (
            <p className="rounded-lg border border-[#D89A06]/40 bg-[#D89A06]/10 px-3 py-2 text-xs font-medium text-foreground">
              <span className="font-bold text-[#8a6104] dark:text-[#D89A06]">Exam tip: </span>
              {script.examTip}
            </p>
          )}
        </div>
      )}

      {/* Transport controls */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={slideIndex === 0 || isActive}
          onClick={() => onSlideChange(Math.max(0, slideIndex - 1))}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border text-foreground disabled:opacity-40 hover:bg-muted transition-colors"
          title="Previous slide"
        >
          <ChevronLeft size={15} />
        </button>
        {state === 'speaking' || state === 'answering' ? (
          <button
            type="button"
            onClick={pausePlayback}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3 text-xs font-semibold hover:opacity-90 transition-opacity"
          >
            <Pause size={14} /> Pause
          </button>
        ) : (
          <button
            type="button"
            disabled={isActive}
            onClick={() => {
              if (state === 'paused' && script) {
                void playSlide(slideIndex, activeChunkRef.current);
              } else {
                void playSlide(slideIndex, 0);
              }
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3 text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition-opacity"
          >
            {state === 'loading' ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
            {state === 'paused' ? 'Resume' : state === 'done' ? 'Replay slide' : 'Start narration'}
          </button>
        )}
        <button
          type="button"
          onClick={() => stopPlayback()}
          disabled={state === 'idle'}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border text-foreground disabled:opacity-40 hover:bg-muted transition-colors"
          title="Stop"
        >
          <Square size={13} />
        </button>
        <button
          type="button"
          disabled={slideIndex + 1 >= slides.length || isActive}
          onClick={() => onSlideChange(Math.min(slides.length - 1, slideIndex + 1))}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border text-foreground disabled:opacity-40 hover:bg-muted transition-colors"
          title="Next slide"
        >
          <ChevronRight size={15} />
        </button>

        <button
          type="button"
          disabled={['checkpoint-loading', 'checkpoint', 'checkpoint-grading'].includes(state) || transcribing}
          onClick={() => {
            if (state === 'asking') {
              speechInput.stop();
              if (recording) {
                suppressTranscribeRef.current = true;
                mediaRecorderRef.current?.stop();
              }
              setInterimText('');
              setState(script ? 'paused' : 'idle');
              return;
            }
            if (state === 'speaking' || state === 'answering') pausePlayback();
            setAskAnswer(null);
            setState('asking');
            if (voiceMode === 'recognition' && speechInput.isSupported) startRecognition('ask');
          }}
          className={cn(
            'inline-flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
            speechInput.isListening || recording
              ? 'bg-[#D89A06] text-[#00004E]'
              : 'border border-border text-foreground hover:bg-muted'
          )}
          title={voiceMode === 'recorder' ? 'Ask Professor Uni (record your question)' : 'Ask Professor Uni (voice)'}
        >
          <Mic size={14} className={speechInput.isListening || recording ? 'animate-pulse' : ''} />
          {recording
            ? 'Recording…'
            : speechInput.isListening
              ? 'Listening…'
              : 'Ask'}
        </button>

        <button
          type="button"
          onClick={() => setRateIdx((i) => (i + 1) % RATES.length)}
          className="inline-flex h-10 min-w-11 items-center justify-center rounded-xl border border-border px-2 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
          title="Speech speed"
        >
          {RATES[rateIdx]}x
        </button>

        {voices.length > 1 && (
          <select
            value={voiceURI}
            onChange={(e) => setVoiceURI(e.target.value)}
            className="h-10 max-w-[180px] rounded-xl border border-border bg-background px-2 text-xs text-foreground"
            title="Voice"
          >
            <option value="">Default voice</option>
            {voices.slice(0, 12).map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {v.name}
              </option>
            ))}
          </select>
        )}

      </div>

      {state === 'error' && errorMessage && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5">
          <p className="min-w-0 flex-1 basis-56 text-sm text-rose-700 dark:text-rose-300">{errorMessage}</p>
          <button
            type="button"
            onClick={() => void playSlide(slideIndex, 0)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3 text-xs font-bold hover:opacity-90 transition-opacity"
          >
            <Play size={13} className="fill-current" /> Retry narration
          </button>
        </div>
      )}
      {state === 'done' && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5">
          <p className="inline-flex min-w-0 flex-1 basis-56 items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-300">
            <Check size={15} /> Lecture complete. Review the exam tips in the transcript, or replay from the start.
          </p>
          <button
            type="button"
            onClick={() => { onSlideChange(0); void playSlide(0, 0); }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3 text-xs font-bold hover:opacity-90 transition-opacity"
          >
            <Play size={13} className="fill-current" /> Replay lecture
          </button>
        </div>
      )}

      {/* Ask bar */}
      {(state === 'asking' || state === 'answering') && (
        <div className="flex flex-col gap-2 rounded-2xl border border-[#D89A06]/50 bg-[#D89A06]/5 p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={askText}
              onChange={(e) => setAskText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && askText.trim()) {
                  speechInput.stop();
                  setInterimText('');
                  if (recording) { suppressTranscribeRef.current = true; mediaRecorderRef.current?.stop(); }
                  void answerCurrentQuestion(askText.trim());
                }
              }}
              placeholder={speechInput.isSupported ? 'Ask a question out loud, or type it here…' : 'Type your question…'}
              className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-[#D89A06]"
            />
            {voiceMode === 'recorder' && (
              <button
                type="button"
                disabled={transcribing}
                onClick={() => void toggleRecording('ask')}
                className={cn(
                  'inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors disabled:opacity-50',
                  recording
                    ? 'bg-[#D89A06] text-[#00004E]'
                    : 'border border-border text-foreground hover:bg-muted'
                )}
                title="Record your question (transcribed by the server)"
              >
                {transcribing ? <Loader2 size={14} className="animate-spin" /> : <Mic size={14} className={recording ? 'animate-pulse' : ''} />}
                {transcribing ? 'Transcribing' : recording ? 'Stop' : 'Record'}
              </button>
            )}
            <button
              type="button"
              disabled={!askText.trim() || state === 'answering'}
              onClick={() => {
                speechInput.stop();
                setInterimText('');
                if (recording) { suppressTranscribeRef.current = true; mediaRecorderRef.current?.stop(); }
                void answerCurrentQuestion(askText.trim());
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3.5 text-xs font-bold disabled:opacity-50"
            >
              {state === 'answering' ? <Loader2 size={14} className="animate-spin" /> : <Mic size={14} />} Ask
            </button>
          </div>
          {interimText && (
            <p className="text-sm italic text-muted-foreground leading-relaxed">“{interimText}”</p>
          )}
          {recording && (
            <p className="text-[11px] font-medium text-[#8a6104] dark:text-[#D89A06]">Recording… tap Stop when you finish speaking.</p>
          )}
          {askAnswer && <p className="text-sm text-foreground leading-relaxed">{askAnswer}</p>}
        </div>
      )}

      {/* Checkpoint card */}
      {(state === 'checkpoint-loading' || state === 'checkpoint' || state === 'checkpoint-grading') && (
        <div className="rounded-2xl border border-[#00004E]/30 dark:border-[#D89A06]/50 bg-[#00004E]/5 dark:bg-[#D89A06]/5 p-4 space-y-2.5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#00004E] dark:text-[#D89A06]">
            <GraduationCap size={14} /> Quick check before Slide {slideIndex + 2}
          </p>
          {state === 'checkpoint-loading' ? (
            <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 size={14} className="animate-spin" /> Preparing your checkpoint…
            </p>
          ) : checkpoint ? (
            <>
              <p className="text-base font-semibold text-foreground leading-relaxed">{checkpoint.question}</p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={checkpointAnswer}
                  onChange={(e) => setCheckpointAnswer(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && checkpointAnswer.trim()) void submitCheckpointAnswer();
                  }}
                  placeholder={speechInput.isSupported ? 'Answer out loud, or type it…' : 'Type your answer…'}
                  className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-[#D89A06]"
                />
                <button
                  type="button"
                  disabled={state === 'checkpoint-grading'}
                  onClick={() => {
                    if (voiceMode === 'recorder' || !speechInput.isSupported) {
                      void toggleRecording('checkpoint');
                    } else if (speechInput.isListening) {
                      speechInput.stop();
                    } else {
                      startRecognition('checkpoint');
                    }
                  }}
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border text-foreground hover:bg-muted"
                  title="Answer by voice"
                >
                  <Mic size={15} className={speechInput.isListening || recording ? 'animate-pulse text-[#D89A06]' : ''} />
                </button>
                <button
                  type="button"
                  disabled={!checkpointAnswer.trim() || state === 'checkpoint-grading'}
                  onClick={() => void submitCheckpointAnswer()}
                  className="inline-flex h-10 items-center rounded-xl bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-4 text-xs font-bold disabled:opacity-50"
                >
                  {state === 'checkpoint-grading' ? <Loader2 size={14} className="animate-spin" /> : 'Check'}
                </button>
                <button
                  type="button"
                  disabled={state === 'checkpoint-grading'}
                  onClick={() => void submitCheckpointAnswer('')}
                  className="inline-flex h-10 items-center rounded-xl border border-border px-3 text-xs font-semibold text-muted-foreground hover:text-foreground disabled:opacity-50"
                >
                  Skip
                </button>
              </div>
              {(speechInput.isListening || recording || transcribing || interimText) && (
                <p className="text-[11px] text-[#8a6104] dark:text-[#D89A06]">
                  {interimText
                    ? `“${interimText}”`
                    : transcribing
                      ? 'Transcribing your recording…'
                      : recording
                        ? 'Recording… tap the mic again to stop.'
                        : 'Listening… speak your answer.'}
                </p>
              )}
            </>
          ) : null}
        </div>
      )}

      {/* Transcript */}
      {showTranscript && script && (
        <div ref={transcriptScrollRef} className="max-h-52 sm:max-h-64 space-y-1.5 overflow-y-auto rounded-2xl border border-border bg-background/60 p-2.5 scroll-smooth">
          {script.segments.map((segment, i) => {
            const isSegmentActive = state === 'speaking' && activeChunk === i;
            return (
              <div
                key={i}
                ref={(el) => { segmentRefs.current[i] = el; }}
                className={cn(
                  'rounded-xl border-l-4 px-3 py-2 transition-colors',
                  isSegmentActive
                    ? 'border-[#D89A06] bg-[#D89A06]/10'
                    : 'border-transparent',
                  state === 'speaking' && i < activeChunk && 'opacity-55'
                )}
              >
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#00004E] dark:text-[#D89A06]">
                  {STAGE_LABELS[segment.stage] || segment.stage}
                </p>
                <p className="text-sm leading-relaxed text-foreground">{segment.text.replace(/<[^>]*>/g, ' ')}</p>
              </div>
            );
          })}
          {!currentSlide && (
            <p className="text-xs text-muted-foreground">Waiting for slides to load…</p>
          )}
        </div>
      )}
      </>
      )}
      </div>
    </section>
  );
}
