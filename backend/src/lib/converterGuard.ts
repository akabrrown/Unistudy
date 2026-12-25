import crypto from 'crypto';
import { redis } from './redis';

/**
 * Converter safety & cost controls (no new paid infra).
 *
 * - Single-flight semaphore: at most one active conversion dispatch from this
 *   process (defense in depth; the queue also runs one job at a time).
 * - Circuit breaker: after repeated dispatch failures, fail fast for a cooldown
 *   so we don't hammer a dead converter.
 * - Content-hash cache (Redis, TTL): if the same file was already rendered,
 *   reuse slide image URLs and skip LibreOffice entirely.
 *
 * All state is process-local except the cache (Redis) which is shared across
 * API/worker instances.
 */

export const MAX_LECTURE_FILE_BYTES = 40 * 1024 * 1024; // 40 MB
export const MAX_SLIDE_COUNT = 250;
export const CONVERTER_CACHE_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
export const CONVERTER_CACHE_PREFIX = 'lecture:conv:v2:';

const DISPATCH_FAILURE_THRESHOLD = 3;
const DISPATCH_COOLDOWN_MS = 60_000;

export type SlideImageMap = Array<{ slide_number: number; image_url: string }>;

export function sha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function isPdfSource(fileUrl: string, contentType?: string | null): boolean {
  const url = (fileUrl || '').toLowerCase();
  const ct = (contentType || '').toLowerCase();
  return ct.includes('application/pdf') || url.includes('.pdf');
}

export function isPptxSource(fileUrl: string, contentType?: string | null): boolean {
  const url = (fileUrl || '').toLowerCase();
  const ct = (contentType || '').toLowerCase();
  return (
    url.includes('.pptx') ||
    ct.includes('presentationml') ||
    ct.includes('powerpoint')
  );
}

class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];
  constructor(private readonly max: number) {}

  async acquire(): Promise<() => void> {
    if (this.active < this.max) {
      this.active += 1;
      return () => this.release();
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.active += 1;
    return () => this.release();
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.waiters.shift();
    if (next) next();
  }

  getActive(): number {
    return this.active;
  }
}

class DispatchCircuitBreaker {
  private failures = 0;
  private openUntil = 0;

  canAttempt(): boolean {
    if (this.openUntil === 0) return true;
    if (Date.now() >= this.openUntil) {
      // half-open: allow one probe
      this.openUntil = 0;
      this.failures = DISPATCH_FAILURE_THRESHOLD - 1;
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    this.failures = 0;
    this.openUntil = 0;
  }

  recordFailure(): void {
    this.failures += 1;
    if (this.failures >= DISPATCH_FAILURE_THRESHOLD) {
      this.openUntil = Date.now() + DISPATCH_COOLDOWN_MS;
    }
  }

  remainingCooldownMs(): number {
    return Math.max(0, this.openUntil - Date.now());
  }
}

export const converterSemaphore = new Semaphore(1);
export const converterDispatchBreaker = new DispatchCircuitBreaker();

export async function withConverterSlot<T>(fn: () => Promise<T>): Promise<T> {
  const release = await converterSemaphore.acquire();
  try {
    return await fn();
  } finally {
    release();
  }
}

export function canDispatchToConverter(): { ok: boolean; reason?: string } {
  if (converterDispatchBreaker.canAttempt()) return { ok: true };
  return {
    ok: false,
    reason: `converter circuit open (${Math.ceil(converterDispatchBreaker.remainingCooldownMs() / 1000)}s cooldown)`,
  };
}

export function recordConverterDispatchSuccess(): void {
  converterDispatchBreaker.recordSuccess();
}

export function recordConverterDispatchFailure(): void {
  converterDispatchBreaker.recordFailure();
}

function cacheKey(hash: string): string {
  return `${CONVERTER_CACHE_PREFIX}${hash}`;
}

export async function getCachedSlideImages(hash: string): Promise<SlideImageMap | null> {
  if (!hash) return null;
  try {
    const raw = await redis.get<SlideImageMap | string>(cacheKey(hash));
    if (!raw) return null;
    const parsed = typeof raw === 'string' ? (JSON.parse(raw) as SlideImageMap) : raw;
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const clean = parsed
      .filter(
        (s) =>
          s &&
          typeof s.slide_number === 'number' &&
          Number.isFinite(s.slide_number) &&
          typeof s.image_url === 'string' &&
          s.image_url.startsWith('http') &&
          !s.image_url.includes('placeholder')
      )
      .map((s) => ({ slide_number: s.slide_number, image_url: s.image_url }));
    return clean.length > 0 ? clean : null;
  } catch (err: any) {
    // Redis unavailable/misconfigured — cache miss, never block processing.
    console.warn('[ConverterGuard] cache read failed:', err?.message || err);
    return null;
  }
}

export async function setCachedSlideImages(hash: string, images: SlideImageMap): Promise<void> {
  if (!hash) return;
  const clean = (images || [])
    .filter(
      (s) =>
        s &&
        typeof s.slide_number === 'number' &&
        typeof s.image_url === 'string' &&
        s.image_url.startsWith('http') &&
        !s.image_url.includes('placeholder')
    )
    .map((s) => ({ slide_number: s.slide_number, image_url: s.image_url }));
  if (clean.length === 0) return;
  try {
    await redis.set(cacheKey(hash), clean, { ex: CONVERTER_CACHE_TTL_SECONDS });
  } catch (err: any) {
    console.warn('[ConverterGuard] cache write failed:', err?.message || err);
  }
}

export function capSlideCount<T>(rows: T[], max = MAX_SLIDE_COUNT): { rows: T[]; truncated: boolean } {
  if (rows.length <= max) return { rows, truncated: false };
  return { rows: rows.slice(0, max), truncated: true };
}
