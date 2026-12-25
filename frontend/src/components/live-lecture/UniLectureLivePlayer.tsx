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
  GraduationCap, Loader2, FileText, Radio,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { apiFetch, apiFetchRaw } from '@/lib/api/client';
import { db } from '@/lib/db';
import { getOptimizedSlideUrl, isPlaceholderSlideUrl } from '@/lib/images';
import { useSpeechInput } from '@/components/chat/useSpeechInput';
import { LiveLectureSpeech, type SpeechChunkInput } from '@/lib/live-lecture/ttsEngine';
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

interface UniLectureLivePlayerProps {
  lectureId: string;
  slides: LiveSlide[];
  slideIndex: number;
  onSlideChange: (index: number) => void;
  courseName?: string | null;
  onClose: () => void;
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
  slides,
  slideIndex,
  onSlideChange,
  courseName,
  onClose,
}: UniLectureLivePlayerProps) {
  const [state, setState] = useState<PlayerState>('idle');
  const [script, setScript] = useState<NarrationScript | null>(null);
  const [activeChunk, setActiveChunk] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(true);
  const [checkpointsEnabled, setCheckpointsEnabled] = useState(true);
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

  const logSession = useCallback(async (completedSlides: number, finished: boolean) => {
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
  }, [lectureId]);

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
  }, [cacheKeyAt, slides, lectureId, slideKeyAt, courseName]);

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
    // Session logging happens once at start and once at completion — logging
    // per slide would burn the per-user request budget during a lecture.
    if (idx + 1 >= slides.length) {
      setState('done');
      void logSession(slides.length, true);
      toast.success('Lecture complete. Great work — review the exam tips in the transcript.');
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
  }, [slides, courseName, advanceFrom]);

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
      toast.error('Browser voice service is unavailable on this network — switched to recording mode. Tap Record and speak.');
      return;
    }
    if (/audio-capture/i.test(m)) {
      toast.error('No microphone detected. Connect a mic or type instead.');
      return;
    }
    if (/blocked|not-allowed/i.test(m)) {
      toast.error('Microphone permission was blocked. Tap the lock/tune icon in the address bar → Site settings → Microphone → Allow, then reload — or type instead.');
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
        toast.error('Voice transcription is not configured on the server yet — type your question instead.');
      } else if (/not found|404/i.test(msg)) {
        toast.error('Voice service is not deployed yet — type your question instead.');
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
        toast.error('Your microphone is busy in another app. Close it there, then try again — or type.');
      } else {
        toast.error('Microphone permission was blocked. Tap the lock/tune icon in the address bar → Site settings → Microphone → Allow, then reload — or type instead.');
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
  // previous recognition is still tearing down — that read as a dead button).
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

  return (
    <div className="flex-shrink-0 border-t border-border bg-card px-3 sm:px-6 py-3 space-y-2.5">
      {/* Header row */}
      <div className="flex items-center gap-2">
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E]">
          <Radio size={15} />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-bold text-foreground leading-tight">UniLecture Live</p>
          <p className="text-[11px] text-muted-foreground leading-tight">
            Slide {slideIndex + 1} of {slides.length}
            {speechMode ? ` · ${speechMode === 'elevenlabs' ? 'Studio voice' : 'Device voice'}` : ''}
            {state === 'speaking' ? ' · narrating…' : state === 'loading' ? ' · preparing narration…' : ''}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-1">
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

      {/* Progress */}
      <div className="h-1.5 rounded-full bg-muted overflow-hidden">
        <div
          className="h-full bg-[#D89A06] transition-all duration-500"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Transport controls */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={slideIndex === 0 || isActive}
          onClick={() => onSlideChange(Math.max(0, slideIndex - 1))}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-foreground disabled:opacity-40 hover:bg-muted transition-colors"
          title="Previous slide"
        >
          <ChevronLeft size={15} />
        </button>
        {state === 'speaking' || state === 'answering' ? (
          <button
            type="button"
            onClick={pausePlayback}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3 text-xs font-semibold hover:opacity-90 transition-opacity"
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
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3 text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition-opacity"
          >
            {state === 'loading' ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
            {state === 'paused' ? 'Resume' : state === 'done' ? 'Replay slide' : 'Start narration'}
          </button>
        )}
        <button
          type="button"
          onClick={() => stopPlayback()}
          disabled={state === 'idle'}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-foreground disabled:opacity-40 hover:bg-muted transition-colors"
          title="Stop"
        >
          <Square size={13} />
        </button>
        <button
          type="button"
          disabled={slideIndex + 1 >= slides.length || isActive}
          onClick={() => onSlideChange(Math.min(slides.length - 1, slideIndex + 1))}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-foreground disabled:opacity-40 hover:bg-muted transition-colors"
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
            'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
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
          className="inline-flex h-8 items-center rounded-md border border-border px-2 text-xs font-medium text-foreground hover:bg-muted transition-colors"
          title="Speech speed"
        >
          {RATES[rateIdx]}x
        </button>

        {voices.length > 1 && (
          <select
            value={voiceURI}
            onChange={(e) => setVoiceURI(e.target.value)}
            className="h-8 max-w-[180px] rounded-md border border-border bg-background px-1.5 text-xs text-foreground"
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

        {state === 'error' && errorMessage && (
          <span className="text-xs text-rose-600 dark:text-rose-400">{errorMessage}</span>
        )}
        {state === 'done' && (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <Check size={13} /> Lecture complete
          </span>
        )}
      </div>

      {/* Ask bar */}
      {(state === 'asking' || state === 'answering') && (
        <div className="flex flex-col gap-2 rounded-lg border border-[#D89A06]/50 bg-[#D89A06]/5 p-3">
          <div className="flex items-center gap-2">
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
              className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 text-sm text-foreground outline-none focus:border-[#D89A06]"
            />
            {voiceMode === 'recorder' && (
              <button
                type="button"
                disabled={transcribing}
                onClick={() => void toggleRecording('ask')}
                className={cn(
                  'inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold transition-colors disabled:opacity-50',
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
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3 text-xs font-semibold disabled:opacity-50"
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
        <div className="rounded-lg border border-[#00004E]/30 dark:border-[#D89A06]/50 bg-[#00004E]/5 dark:bg-[#D89A06]/5 p-3 space-y-2">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#00004E] dark:text-[#D89A06]">
            <GraduationCap size={14} /> Quick check before Slide {slideIndex + 2}
          </p>
          {state === 'checkpoint-loading' ? (
            <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 size={14} className="animate-spin" /> Preparing your checkpoint…
            </p>
          ) : checkpoint ? (
            <>
              <p className="text-sm font-medium text-foreground leading-relaxed">{checkpoint.question}</p>
              <div className="flex items-center gap-2">
                <input
                  value={checkpointAnswer}
                  onChange={(e) => setCheckpointAnswer(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && checkpointAnswer.trim()) void submitCheckpointAnswer();
                  }}
                  placeholder={speechInput.isSupported ? 'Answer out loud, or type it…' : 'Type your answer…'}
                  className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 text-sm text-foreground outline-none focus:border-[#D89A06]"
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
                  className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border text-foreground hover:bg-muted"
                  title="Answer by voice"
                >
                  <Mic size={15} className={speechInput.isListening || recording ? 'animate-pulse text-[#D89A06]' : ''} />
                </button>
                <button
                  type="button"
                  disabled={!checkpointAnswer.trim() || state === 'checkpoint-grading'}
                  onClick={() => void submitCheckpointAnswer()}
                  className="inline-flex h-9 items-center rounded-md bg-[#00004E] dark:bg-[#D89A06] text-white dark:text-[#00004E] px-3 text-xs font-semibold disabled:opacity-50"
                >
                  {state === 'checkpoint-grading' ? <Loader2 size={14} className="animate-spin" /> : 'Check'}
                </button>
                <button
                  type="button"
                  disabled={state === 'checkpoint-grading'}
                  onClick={() => void submitCheckpointAnswer('')}
                  className="inline-flex h-9 items-center rounded-md border border-border px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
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
        <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-background/60 p-3">
          {script.segments.map((segment, i) => {
            const isSegmentActive = state === 'speaking' && activeChunk === i;
            return (
              <div
                key={i}
                className={cn(
                  'rounded-md border-l-4 px-2.5 py-1.5 transition-colors',
                  isSegmentActive
                    ? 'border-[#D89A06] bg-[#D89A06]/10'
                    : 'border-transparent'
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
    </div>
  );
}
