'use client';

/**
 * Gemini Live client transport (BidiGenerateContent over WebSocket).
 *
 * Browser connects directly to Google with a short-lived ephemeral token
 * minted by our backend (see POST /api/ai/live-session). Mic audio streams
 * as 16 kHz PCM in 20 ms chunks; model audio arrives as 24 kHz PCM and is
 * scheduled on an AudioContext playback queue. Server VAD barge-in arrives
 * as `interrupted: true` — we flush queued playback immediately. Muting
 * sends silence (gain 0) rather than stopping the stream, so the 120-second
 * client-inactivity timeout never fires while a session is open.
 */

export interface LiveToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface GeminiLiveHandlers {
  onTranscript: (role: 'user' | 'model', text: string) => void;
  onToolCall: (call: LiveToolCall) => Promise<Record<string, unknown>>;
  onInterrupted?: () => void;
  onTurnComplete?: () => void;
  onGoAway?: (timeLeft: string) => void;
  onModelAudio?: () => void;
  onClose?: (code: number, reason: string) => void;
}

export interface GeminiLiveConnectOptions {
  token: string;
  model: string;
  voiceName: string;
  systemInstruction: string;
  tools: Array<Record<string, unknown>>;
}

const WS_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

const MIC_SAMPLE_RATE = 16000;
const PLAY_SAMPLE_RATE = 24000;
const CHUNK_SAMPLES = 640; // 20 ms at 16 kHz

function floatToInt16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function base64ToInt16Float(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const ints = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const floats = new Float32Array(ints.length);
  for (let i = 0; i < ints.length; i++) floats[i] = ints[i] / 32768;
  return floats;
}

export class GeminiLiveClient {
  private ws: WebSocket | null = null;
  private micStream: MediaStream | null = null;
  private micCtx: AudioContext | null = null;
  private micGain: GainNode | null = null;
  private playCtx: AudioContext | null = null;
  private playSources: AudioBufferSourceNode[] = [];
  private nextPlayTime = 0;
  private sampleBuffer: Float32Array = new Float32Array(0);
  private resumptionHandle: string | null = null;
  private muted = false;
  private closedByClient = false;

  constructor(private handlers: GeminiLiveHandlers) {}

  get isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  async connect(options: GeminiLiveConnectOptions): Promise<void> {
    const url = `${WS_URL}?access_token=${encodeURIComponent(options.token)}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    // Google sends JSON control messages as binary frames — decode as text.
    ws.binaryType = 'arraybuffer';
    this.closedByClient = false;

    return new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        try { ws.close(); } catch { /*;*/
        }
        reject(new Error('Live session setup timed out. Try again.'));
      }, 20000);

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            setup: {
              model: options.model.startsWith('models/') ? options.model : `models/${options.model}`,
              generationConfig: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: { prebuiltVoiceConfig: { voiceName: options.voiceName } },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction: { parts: [{ text: options.systemInstruction }] },
              tools: options.tools.length ? [{ functionDeclarations: options.tools }] : [],
              sessionResumption: this.resumptionHandle ? { handle: this.resumptionHandle } : {},
            },
          })
        );
      };

      let settled = false;
      const succeed = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve();
      };
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(err);
      };

      ws.onerror = () => {
        fail(new Error('Live session connection failed. Check your connection and try again.'));
      };

      ws.onclose = (event) => {
        if (!settled) {
          fail(new Error(`Live connection closed during setup (${event.code})${event.reason ? `: ${event.reason}` : ''}`));
          return;
        }
        this.stopMic();
        if (!this.closedByClient) {
          this.handlers.onClose?.(event.code, event.reason);
        }
      };

      ws.onmessage = (event) => {
        void this.handleMessage(event.data, succeed);
      };
    });
  }

  private async handleMessage(data: unknown, onSetupComplete: () => void): Promise<void> {
    let msg: any;
    try {
      // Google sends control messages as binary frames — decode them all.
      let raw = '';
      if (typeof data === 'string') raw = data;
      else if (data instanceof ArrayBuffer) raw = new TextDecoder().decode(data);
      else if (typeof Blob !== 'undefined' && data instanceof Blob) raw = await data.text();
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    // Resumption handles arrive as sessionResumptionUpdate.newHandle.
    const handle = msg.sessionResumptionUpdate?.newHandle || msg.sessionResumption?.handle;
    if (typeof handle === 'string' && handle) {
      this.resumptionHandle = handle;
    }
    if (msg.setupComplete) {
      onSetupComplete();
      return;
    }
    if (msg.goAway) {
      this.handlers.onGoAway?.(String(msg.goAway.timeLeft || ''));
      return;
    }
    if (msg.toolCall?.functionCalls?.length) {
      const functionResponses: Array<Record<string, unknown>> = [];
      for (const fc of msg.toolCall.functionCalls) {
        let result: Record<string, unknown>;
        try {
          result = await this.handlers.onToolCall({
            id: String(fc.id || ''),
            name: String(fc.name || ''),
            args: (fc.args || {}) as Record<string, unknown>,
          });
        } catch (err: any) {
          result = { error: String(err?.message || err) };
        }
        functionResponses.push({ name: fc.name, id: fc.id, response: { result } });
      }
      this.sendJson({ toolResponse: { functionResponses } });
      return;
    }

    const sc = msg.serverContent;
    if (!sc) return;
    if (sc.interrupted) {
      this.flushPlayback();
      this.handlers.onInterrupted?.();
    }
    if (sc.modelTurn?.parts) {
      for (const part of sc.modelTurn.parts) {
        if (part.inlineData?.data) {
          this.enqueueAudio(part.inlineData.data);
          this.handlers.onModelAudio?.();
        }
      }
    }
    if (sc.outputTranscription?.text) {
      this.handlers.onTranscript('model', sc.outputTranscription.text);
    }
    if (sc.inputTranscription?.text) {
      this.handlers.onTranscript('user', sc.inputTranscription.text);
    }
    if (sc.turnComplete) {
      this.handlers.onTurnComplete?.();
    }
  }

  private sendJson(value: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(value));
    }
  }

  sendText(text: string) {
    this.sendJson({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text }] }],
        turnComplete: true,
      },
    });
  }

  /** Append context without triggering a spoken response (turnComplete: false). */
  sendContext(text: string) {
    this.sendJson({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text }] }],
        turnComplete: false,
      },
    });
  }

  sendVideoFrame(jpegBase64: string) {
    this.sendJson({
      realtimeInput: { video: { data: jpegBase64, mimeType: 'image/jpeg' } },
    });
  }

  async startMic(): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.micStream = stream;
    const ctx = createAudioContext(MIC_SAMPLE_RATE);
    this.micCtx = ctx;

    const source = ctx.createMediaStreamSource(stream);
    const gain = ctx.createGain();
    gain.gain.value = this.muted ? 0 : 1;
    this.micGain = gain;
    source.connect(gain);

    // Silent sink keeps the graph pulling samples in every browser.
    const sink = ctx.createGain();
    sink.gain.value = 0;
    sink.connect(ctx.destination);

    let workletReady = false;
    if (ctx.audioWorklet) {
      try {
        // Same-origin static module — blob: worklets are blocked by our CSP.
        await ctx.audioWorklet.addModule('/live-lecture/pcm-worklet.js');
        workletReady = true;
      } catch {
        workletReady = false;
      }
    }

    if (workletReady) {
      const node = new AudioWorkletNode(ctx, 'pcm-capture');
      node.port.onmessage = (e) => this.pushSamples(new Float32Array(e.data));
      gain.connect(node);
      node.connect(sink);
    } else {
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (e: AudioProcessingEvent) => {
        this.pushSamples(e.inputBuffer.getChannelData(0).slice(0));
      };
      gain.connect(processor);
      processor.connect(sink);
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.micGain && this.micCtx) {
      this.micGain.gain.setValueAtTime(muted ? 0 : 1, this.micCtx.currentTime);
    }
  }

  private pushSamples(samples: Float32Array) {
    const merged = new Float32Array(this.sampleBuffer.length + samples.length);
    merged.set(this.sampleBuffer);
    merged.set(samples, this.sampleBuffer.length);
    let offset = 0;
    while (merged.length - offset >= CHUNK_SAMPLES) {
      const chunk = merged.slice(offset, offset + CHUNK_SAMPLES);
      this.sendJson({
        realtimeInput: {
          audio: { data: floatToInt16Base64(chunk), mimeType: 'audio/pcm;rate=16000' },
        },
      });
      offset += CHUNK_SAMPLES;
    }
    this.sampleBuffer = merged.slice(offset);
  }

  private ensurePlayCtx(): AudioContext {
    if (!this.playCtx) {
      this.playCtx = createAudioContext(PLAY_SAMPLE_RATE);
      this.nextPlayTime = this.playCtx.currentTime;
    }
    const ctx = this.playCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    return ctx;
  }

  private enqueueAudio(base64: string) {
    try {
      const ctx = this.ensurePlayCtx();
      const floats = base64ToInt16Float(base64);
      if (floats.length === 0) return;
      const buffer = ctx.createBuffer(1, floats.length, PLAY_SAMPLE_RATE);
      buffer.getChannelData(0).set(floats);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime, this.nextPlayTime);
      source.start(startAt);
      this.nextPlayTime = startAt + buffer.duration;
      this.playSources.push(source);
      source.onended = () => {
        this.playSources = this.playSources.filter((s) => s !== source);
      };
    } catch {
      // Playback errors must never kill the session.
    }
  }

  flushPlayback() {
    for (const source of this.playSources) {
      try { source.stop(); } catch { /* already stopped */ }
    }
    this.playSources = [];
    if (this.playCtx) {
      this.nextPlayTime = this.playCtx.currentTime;
    }
  }

  private stopMic() {
    try {
      this.micStream?.getTracks().forEach((t) => t.stop());
    } catch { /* noop */ }
    this.micStream = null;
    if (this.micCtx) {
      void this.micCtx.close().catch(() => {});
      this.micCtx = null;
    }
    this.micGain = null;
    this.sampleBuffer = new Float32Array(0);
  }

  disconnect() {
    this.closedByClient = true;
    this.flushPlayback();
    this.stopMic();
    try {
      this.ws?.close(1000, 'done');
    } catch { /* noop */ }
    this.ws = null;
    if (this.playCtx) {
      void this.playCtx.close().catch(() => {});
      this.playCtx = null;
    }
  }
}

function createAudioContext(sampleRate?: number): AudioContext {
  const Ctor = window.AudioContext || (window as any).webkitAudioContext;
  return sampleRate ? new Ctor({ sampleRate }) : new Ctor();
}
