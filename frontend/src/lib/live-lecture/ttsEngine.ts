'use client';

/**
 * UniLecture Live speech engine.
 *
 * Hybrid voice strategy: try server-side ElevenLabs TTS first (only when
 * ELEVENLABS_API_KEY is configured server-side; the backend route returns
 * 503 otherwise), and fall back permanently to browser speechSynthesis for
 * the rest of the session. Chunks are pedagogical segments with timed pauses
 * (from shared/lib/lectureNarrator splitNarrationSegments).
 */

import { apiFetchRaw } from '@/lib/api/client';

export interface SpeechChunkInput {
  text: string;
  pauseAfterMs: number;
}

export type PlaybackResult = 'completed' | 'cancelled';
export type SpeechMode = 'elevenlabs' | 'browser';

interface SpeakOptions {
  rate?: number;
  voiceURI?: string | null;
  onChunkStart?: (index: number) => void;
}

export class LiveLectureSpeech {
  mode: SpeechMode | null = null;

  private cancelled = false;
  private audio: HTMLAudioElement | null = null;
  private utterances: SpeechSynthesisUtterance[] = [];
  private pauseTimer: ReturnType<typeof setTimeout> | null = null;
  private pauseResolve: (() => void) | null = null;

  reset() {
    this.cancelled = false;
  }

  stop() {
    this.cancelled = true;
    if (this.pauseTimer) {
      clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
    this.pauseResolve?.();
    this.pauseResolve = null;
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }
    try {
      this.audio?.pause();
    } catch {
      // ignore
    }
    this.audio = null;
    this.utterances = [];
  }

  private sleep(ms: number): Promise<void> {
    if (this.cancelled || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      this.pauseResolve = resolve;
      this.pauseTimer = setTimeout(() => {
        this.pauseTimer = null;
        this.pauseResolve = null;
        resolve();
      }, ms);
    });
  }

  private speakBrowserChunk(text: string, rate: number, voiceURI?: string | null): Promise<void> {
    return new Promise((resolve) => {
      if (this.cancelled || typeof window === 'undefined' || !('speechSynthesis' in window)) {
        resolve();
        return;
      }
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = rate;
      utterance.pitch = 1;
      const voices = window.speechSynthesis.getVoices();
      const voice =
        (voiceURI ? voices.find((v) => v.voiceURI === voiceURI) : undefined) ||
        voices.find((v) => v.lang?.toLowerCase().startsWith('en')) ||
        voices[0];
      if (voice) utterance.voice = voice;
      // Keep a strong reference: Chrome garbage-collects detached utterances.
      this.utterances.push(utterance);
      utterance.onend = () => resolve();
      utterance.onerror = () => resolve();
      window.speechSynthesis.speak(utterance);
    });
  }

  private async speakElevenChunk(text: string): Promise<boolean> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      const res = await apiFetchRaw('/ai/tts', {
        method: 'POST',
        body: JSON.stringify({ text }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      const blob = await res.blob();
      if (!blob || blob.size === 0) return false;
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      this.audio = audio;
      await new Promise<void>((resolve) => {
        audio.onended = () => resolve();
        audio.onerror = () => resolve();
        audio.play().catch(() => resolve());
      });
      URL.revokeObjectURL(url);
      if (this.audio === audio) this.audio = null;
      return true;
    } catch {
      return false;
    }
  }

  async speakChunks(chunks: SpeechChunkInput[], options: SpeakOptions = {}): Promise<PlaybackResult> {
    this.reset();
    const rate = options.rate ?? 1;
    for (let i = 0; i < chunks.length; i++) {
      if (this.cancelled) return 'cancelled';
      options.onChunkStart?.(i);
      const chunk = chunks[i];
      if (!chunk.text.trim()) continue;

      if (this.mode === 'browser') {
        await this.speakBrowserChunk(chunk.text, rate, options.voiceURI);
      } else {
        const elevenOk = await this.speakElevenChunk(chunk.text);
        if (elevenOk) {
          this.mode = 'elevenlabs';
        } else {
          // ElevenLabs unavailable (no key / upstream error): browser for the
          // rest of this session so lectures never stall on voice probing.
          this.mode = 'browser';
          await this.speakBrowserChunk(chunk.text, rate, options.voiceURI);
        }
      }

      if (this.cancelled) return 'cancelled';
      if (chunk.pauseAfterMs > 0) await this.sleep(chunk.pauseAfterMs);
      if (this.cancelled) return 'cancelled';
    }
    return 'completed';
  }

  async speakText(text: string, options: SpeakOptions = {}): Promise<PlaybackResult> {
    const cleaned = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned) return 'completed';
    return this.speakChunks([{ text: cleaned, pauseAfterMs: 0 }], options);
  }
}
