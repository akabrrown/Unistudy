import { v2 as cloudinary } from 'cloudinary';
import { createClient } from '@supabase/supabase-js';
import { normalizePastPaperTitle, extractCourseCode } from '@/lib/past-papers/titleNormalizer';
import {
  isArchiveSourceEnabled,
  searchArchivePapers,
  downloadArchivePaper,
} from '@/lib/past-papers/upsaArchive';

const KLOK_BASE_URL = process.env.KLOK_BASE_URL || 'https://kloksearch.vercel.app';
// Credentials must come from the environment. Never hardcode provider keys.
const KLOK_API_KEY = process.env.KLOK_API_KEY || '';
const hasKlokCredentials = Boolean(KLOK_API_KEY);
// Paper source: 'klok' (external gateway) or 'upsa' (own UPSA-Virtual archive proxy).
const PAPER_SOURCE = (process.env.PAST_PAPER_SOURCE || 'klok').toLowerCase();
const useArchiveSource = PAPER_SOURCE === 'upsa' || PAPER_SOURCE === 'archive';
const KLOK_UA = 'UniStudyBankSync/1.0 (+https://unistudy.app)';
const KLOK_TIMEOUT_MS = 15000;
const DOWNLOAD_TIMEOUT_MS = 30000;
const MAX_ITEMS_PER_COURSE = 25;
const MAX_NEW_DOWNLOADS_PER_COURSE = 5;
const DEFAULT_MAX_CODES = 3;
const HARD_MAX_CODES = 10;
const LOCK_NAME = 'past_paper_bank_sync';
const LOCK_TTL_MS = 2 * 60 * 1000;
const COURSE_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const FAILURE_COOLDOWN_MS = 30 * 60 * 1000;
const RATE_LIMIT_COOLDOWN_MS = 60 * 60 * 1000;

type KlokFetchResult = {
  items: any[];
  status: number;
  ok: boolean;
  rateLimited: boolean;
  retryAfterMs?: number;
  error?: string;
};

export type CourseSyncStats = {
  code: string;
  totalFound: number;
  newlyIngested: number;
  skippedExisting: number;
  downloads: number;
  klokErrors: number;
  rateLimited: boolean;
  status: 'ok' | 'cooldown' | 'rate_limited' | 'error' | 'partial_error' | 'locked';
};

export type SyncSummary = {
  checkedCodes: string[];
  totalFound: number;
  newlyIngested: number;
  skippedExisting: number;
  downloads: number;
  klokErrors: number;
  rateLimited: boolean;
  locked: boolean;
  lockOwner?: string | null;
  lockUntil?: string | null;
  durationMs: number;
  codeResults: CourseSyncStats[];
};

export function isKlokIngestEnabled(): boolean {
  return useArchiveSource ? isArchiveSourceEnabled() : hasKlokCredentials;
}

export function getPaperSource(): 'klok' | 'upsa' {
  return useArchiveSource ? 'upsa' : 'klok';
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = KLOK_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

cloudinary.config({
  cloud_name: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME || 'dtauhhlve',
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export function getServiceSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

function parseYear(val: any): number {
  if (typeof val === 'number') return val;
  if (!val) return new Date().getFullYear();
  const m = String(val).match(/(\d{4})/);
  return m ? parseInt(m[1], 10) : new Date().getFullYear();
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(value: string | null): number | undefined {
  if (!value) return undefined;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, 10 * 60 * 1000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, Math.min(date - Date.now(), 10 * 60 * 1000));
  return undefined;
}

function isRateLimitedStatus(status: number) {
  return status === 429 || status === 402 || status === 403 || status === 503;
}

const klokCache = new Map<string, { data: any[]; expiresAt: number }>();
const KLOK_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes TTL

async function fetchKlokPapersDetailed(query?: string): Promise<KlokFetchResult> {
  if (useArchiveSource) {
    if (!isArchiveSourceEnabled()) {
      return { items: [], status: 0, ok: false, rateLimited: false, error: 'missing_credentials' };
    }
    const cacheKey = `archive:${(query || '').toLowerCase().trim()}`;
    const cachedArchive = klokCache.get(cacheKey);
    if (cachedArchive && Date.now() < cachedArchive.expiresAt) {
      return { items: cachedArchive.data, status: 200, ok: true, rateLimited: false };
    }
    const items = await searchArchivePapers(query);
    klokCache.set(cacheKey, { data: items, expiresAt: Date.now() + KLOK_CACHE_TTL_MS });
    return { items, status: 200, ok: true, rateLimited: false };
  }

  if (!hasKlokCredentials) return { items: [], status: 0, ok: false, rateLimited: false, error: 'missing_credentials' };
  const cacheKey = (query || '').toLowerCase().trim();
  const cached = klokCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return { items: cached.data, status: 200, ok: true, rateLimited: false };
  }

  try {
    const url = new URL('/api/v1/past-questions', KLOK_BASE_URL);
    if (query) url.searchParams.set('q', query);

    const res = await fetchWithTimeout(url.toString(), {
      headers: {
        'x-klok-api-key': KLOK_API_KEY,
        'Accept': 'application/json',
        'User-Agent': KLOK_UA,
      },
      next: { revalidate: 300 },
    } as RequestInit, KLOK_TIMEOUT_MS);

    if (!res.ok) {
      return {
        items: [],
        status: res.status,
        ok: false,
        rateLimited: isRateLimitedStatus(res.status),
        retryAfterMs: parseRetryAfterMs(res.headers.get('retry-after')),
        error: `http_${res.status}`,
      };
    }

    const data = await res.json().catch(() => ({}));
    const items = (data?.items && Array.isArray(data.items))
      ? data.items
      : (Array.isArray(data) ? data : []);

    klokCache.set(cacheKey, { data: items, expiresAt: Date.now() + KLOK_CACHE_TTL_MS });
    return { items, status: res.status, ok: true, rateLimited: false };
  } catch (err: any) {
    const msg = err?.name === 'AbortError' ? 'timeout' : (err?.message || 'fetch_failed');
    console.warn(`[fetchKlokPapers] failed for query "${query}":`, msg);
    return { items: cached ? cached.data : [], status: 0, ok: false, rateLimited: false, error: msg };
  }
}

/** Public compat export */
export async function fetchKlokPapers(query?: string): Promise<any[]> {
  const result = await fetchKlokPapersDetailed(query);
  return result.items;
}

import { compressPdfBuffer } from '@/lib/pdf/compressPdf';

function uploadBufferToCloudinary(buf: Buffer, publicId: string): Promise<string | null> {
  return compressPdfBuffer(buf).then((compressed) => {
    if (compressed.savedBytes > 0) {
      console.log(
        `[PastPaperStorage] compressed ${Math.round(compressed.originalSize / 1024)}KB -> ${Math.round(
          compressed.compressedSize / 1024
        )}KB (saved ${Math.round(compressed.savedBytes / 1024)}KB)`
      );
    }
    return new Promise<string | null>((resolve) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: 'unistudy_past_papers',
          resource_type: 'image',
          public_id: publicId.replace(/[^a-zA-Z0-9_-]/g, '_'),
          format: 'pdf',
          overwrite: true,
        },
        (error, result) => {
          if (error) {
            console.warn('[uploadPaperPdfToCloudinary] Cloudinary upload error:', error.message);
            resolve(null);
          } else {
            resolve(result?.secure_url || null);
          }
        }
      );
      stream.end(compressed.buffer);
    });
  });
}

async function uploadPaperPdfToCloudinaryDetailed(paperId: string, publicId: string): Promise<{ url: string | null; status: number; rateLimited: boolean; error?: string }> {
  try {
    let buf: Buffer;
    let status = 200;

    if (useArchiveSource) {
      // Own UPSA-Virtual archive proxy: throttled, session-reusing download.
      const dl = await downloadArchivePaper(paperId);
      if (!dl) return { url: null, status: 0, rateLimited: false, error: 'archive_download_failed' };
      buf = dl.buffer;
    } else {
      if (!hasKlokCredentials) return { url: null, status: 0, rateLimited: false, error: 'missing_credentials' };
      const downloadUrl = `${KLOK_BASE_URL}/api/v1/past-questions/download?id=${encodeURIComponent(paperId)}&download=1`;
      const res = await fetchWithTimeout(downloadUrl, {
        headers: {
          'x-klok-api-key': KLOK_API_KEY,
          'Accept': 'application/pdf,*/*',
          'User-Agent': KLOK_UA,
        },
      }, DOWNLOAD_TIMEOUT_MS);

      status = res.status;
      if (!res.ok) {
        console.warn(`[uploadPaperPdfToCloudinary] Failed to download paper ${paperId}: status ${res.status}`);
        return { url: null, status: res.status, rateLimited: isRateLimitedStatus(res.status), error: `http_${res.status}` };
      }

      const arrayBuf = await res.arrayBuffer();
      buf = Buffer.from(arrayBuf);
      if (buf.length === 0) return { url: null, status: res.status, rateLimited: false, error: 'empty_pdf' };
    }

    const url = await uploadBufferToCloudinary(buf, publicId);
    return { url, status, rateLimited: false, error: url ? undefined : 'cloudinary_upload_failed' };
  } catch (err: any) {
    const msg = err?.name === 'AbortError' ? 'timeout' : (err?.message || 'download_failed');
    console.warn('[uploadPaperPdfToCloudinary] Exception:', msg);
    return { url: null, status: 0, rateLimited: false, error: msg };
  }
}

/** Public compat export */
export async function uploadPaperPdfToCloudinary(paperId: string, publicId: string): Promise<string | null> {
  const result = await uploadPaperPdfToCloudinaryDetailed(paperId, publicId);
  return result.url;
}

async function findExistingPaper(supabase: any, args: {
  paperItem: any;
  courseId?: string | null;
  normalizedCode: string;
  year: number;
  examType: 'mid-semester' | 'end-semester';
  cleanSearchTitle: string;
}) {
  const { paperItem, courseId, normalizedCode, year, examType, cleanSearchTitle } = args;

  // Fast path: klok_id lookup (avoids fuzzy scan/download decisions).
  if (paperItem?.id) {
    try {
      const { data: byKlok } = await supabase
        .from('past_papers')
        .select('id, title, course_id, klok_id, past_paper_pages!past_paper_pages_past_paper_id_fkey(id, image_url)')
        .eq('klok_id', String(paperItem.id))
        .limit(1)
        .maybeSingle();
      if (byKlok?.id) return byKlok;
    } catch { /* ignore */ }
  }

  let checkQuery = supabase
    .from('past_papers')
    .select('id, title, course_id, klok_id, past_paper_pages!past_paper_pages_past_paper_id_fkey(id, image_url)')
    .eq('year', year)
    .eq('exam_type', examType);

  if (courseId && normalizedCode) {
    checkQuery = checkQuery.or(`course_id.eq.${courseId},normalized_course_code.eq.${normalizedCode}`);
  } else if (normalizedCode) {
    checkQuery = checkQuery.eq('normalized_course_code', normalizedCode);
  } else if (courseId) {
    checkQuery = checkQuery.eq('course_id', courseId);
  }

  const { data: existingList } = await checkQuery;
  if (!Array.isArray(existingList) || existingList.length === 0) return null;

  return existingList.find((p: any) => {
    const pClean = (p.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return pClean === cleanSearchTitle || pClean.includes(cleanSearchTitle) || cleanSearchTitle.includes(pClean);
  }) || existingList[0];
}

export async function ensurePaperIngested(
  paperItem: any,
  course: { id?: string | null; course_code: string; title?: string },
  userId?: string | null
): Promise<{ id: string; file_url: string | null; status: 'existing' | 'ingested' | 'metadata_only' | 'skipped' | 'error'; rateLimited?: boolean; error?: string }> {
  const supabase = getServiceSupabase();
  if (!supabase) return { id: paperItem.id, file_url: null, status: 'error', error: 'missing_service_supabase' };

  const rawName = paperItem.name || paperItem.filename || paperItem.title || paperItem.id || 'Past Examination Paper';
  const cleanTitle = normalizePastPaperTitle(rawName);
  const year = parseYear(paperItem.year || cleanTitle);
  const isMidterm = cleanTitle.toLowerCase().includes('mid') || cleanTitle.toLowerCase().includes('interim');
  const normalizedCode = (course.course_code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const cleanSearchTitle = cleanTitle.toLowerCase().replace(/[^a-z0-9]/g, '');

  try {
    const existing = await findExistingPaper(supabase, {
      paperItem,
      courseId: course.id || null,
      normalizedCode,
      year,
      examType: isMidterm ? 'mid-semester' : 'end-semester',
      cleanSearchTitle,
    });

    if (existing?.id) {
      if (course.id && !existing.course_id) {
        void supabase.from('past_papers').update({ course_id: course.id }).eq('id', existing.id);
      }
      if (paperItem?.id && !existing.klok_id) {
        void supabase.from('past_papers').update({ klok_id: String(paperItem.id) }).eq('id', existing.id).is('klok_id', null);
      }
      const existingPages = (existing as any).past_paper_pages;
      const existingUrl = Array.isArray(existingPages) && existingPages.length > 0 ? existingPages[0]?.image_url : null;
      if (existingUrl) {
        return { id: existing.id, file_url: existingUrl, status: 'existing' };
      }

      // Metadata exists but file is missing: attempt one bounded download to heal the record.
      const healPublicId = `${normalizedCode || 'EXAM'}_${year}_${isMidterm ? 'midterm' : 'final'}_${Date.now()}`;
      const upload = await uploadPaperPdfToCloudinaryDetailed(String(paperItem.id), healPublicId);
      if (upload.rateLimited) {
        return { id: existing.id, file_url: null, status: 'error', rateLimited: true, error: upload.error || 'rate_limited' };
      }
      if (upload.url) {
        await supabase.from('past_paper_pages').insert({ past_paper_id: existing.id, page_number: 1, image_url: upload.url });
        return { id: existing.id, file_url: upload.url, status: 'ingested' };
      }
      return { id: existing.id, file_url: null, status: 'metadata_only', error: upload.error };
    }

    // Download + upload only for genuinely new papers.
    const publicId = `${normalizedCode || 'EXAM'}_${year}_${isMidterm ? 'midterm' : 'final'}_${Date.now()}`;
    const upload = await uploadPaperPdfToCloudinaryDetailed(String(paperItem.id), publicId);
    if (upload.rateLimited) {
      return { id: paperItem.id, file_url: null, status: 'error', rateLimited: true, error: upload.error || 'rate_limited' };
    }

    const { data: newPaper, error: insertErr } = await supabase
      .from('past_papers')
      .insert({
        course_id: course.id || null,
        user_id: userId || null,
        title: cleanTitle,
        year,
        exam_type: isMidterm ? 'mid-semester' : 'end-semester',
        status: 'ready',
        course_code: course.course_code || 'EXAM',
        normalized_course_code: normalizedCode || null,
        shared_to_community: true,
        klok_id: paperItem.id ? String(paperItem.id) : null,
      })
      .select('id')
      .single();

    if (insertErr || !newPaper) {
      console.warn('[ensurePaperIngested] Insert past_paper warning:', insertErr?.message);
      return { id: paperItem.id, file_url: upload.url, status: 'error', error: insertErr?.message || 'insert_failed' };
    }

    if (upload.url) {
      await supabase.from('past_paper_pages').insert({
        past_paper_id: newPaper.id,
        page_number: 1,
        image_url: upload.url,
      });
    }

    return { id: newPaper.id, file_url: upload.url, status: upload.url ? 'ingested' : 'metadata_only' };
  } catch (err: any) {
    console.warn('[ensurePaperIngested] Ingest exception:', err?.message || err);
    return { id: paperItem.id, file_url: null, status: 'error', error: err?.message || 'exception' };
  }
}

async function getSyncStateMap(supabase: any, codes: string[]) {
  const map = new Map<string, any>();
  if (!codes.length) return map;
  try {
    const { data } = await supabase
      .from('past_paper_sync_state')
      .select('course_code,last_attempt_at,last_success_at,last_status,last_error,consecutive_failures,next_retry_at')
      .in('course_code', codes);
    for (const row of data || []) map.set(row.course_code, row);
  } catch { /* table may not exist yet */ }
  return map;
}

async function upsertSyncState(supabase: any, code: string, patch: Record<string, any>) {
  try {
    await supabase.from('past_paper_sync_state').upsert({
      course_code: code,
      ...patch,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'course_code' });
  } catch { /* non-fatal */ }
}

async function acquireSyncLock(supabase: any, owner: string) {
  const now = Date.now();
  const lockUntil = new Date(now + LOCK_TTL_MS).toISOString();
  try {
    const { data: existing } = await supabase
      .from('integration_sync_locks')
      .select('name,locked_until,locked_by')
      .eq('name', LOCK_NAME)
      .maybeSingle();

    if (existing?.locked_until && new Date(existing.locked_until).getTime() > now) {
      return { acquired: false, lockedUntil: existing.locked_until as string, lockedBy: (existing.locked_by as string | null) || null };
    }

    if (!existing) {
      const { error } = await supabase.from('integration_sync_locks').insert({
        name: LOCK_NAME,
        locked_until: lockUntil,
        locked_by: owner,
        meta: { pid: process.pid },
        updated_at: new Date().toISOString(),
      });
      if (!error) return { acquired: true, lockedUntil: lockUntil, lockedBy: owner };
    }

    const { data: updated } = await supabase
      .from('integration_sync_locks')
      .update({ locked_until: lockUntil, locked_by: owner, meta: { pid: process.pid }, updated_at: new Date().toISOString() })
      .eq('name', LOCK_NAME)
      .lt('locked_until', new Date(now).toISOString())
      .select('name')
      .maybeSingle();
    if (updated) return { acquired: true, lockedUntil: lockUntil, lockedBy: owner };

    const { data: current } = await supabase
      .from('integration_sync_locks')
      .select('locked_until,locked_by')
      .eq('name', LOCK_NAME)
      .maybeSingle();
    if (current?.locked_until && new Date(current.locked_until).getTime() > now) {
      return { acquired: false, lockedUntil: current.locked_until as string, lockedBy: (current.locked_by as string | null) || null };
    }
    // last resort: take stale lock
    await supabase.from('integration_sync_locks').upsert({
      name: LOCK_NAME, locked_until: lockUntil, locked_by: owner, meta: { pid: process.pid }, updated_at: new Date().toISOString(),
    }, { onConflict: 'name' });
    return { acquired: true, lockedUntil: lockUntil, lockedBy: owner };
  } catch {
    // If lock table not deployed yet, do not block sync.
    return { acquired: true, lockedUntil: null, lockedBy: owner, degraded: true as const };
  }
}

async function releaseSyncLock(supabase: any, owner: string) {
  try {
    await supabase
      .from('integration_sync_locks')
      .update({ locked_until: new Date(0).toISOString(), updated_at: new Date().toISOString() })
      .eq('name', LOCK_NAME)
      .eq('locked_by', owner);
  } catch { /* non-fatal */ }
}

function pickCodesForRun(codes: string[], stateMap: Map<string, any>, maxCodes: number, force: boolean) {
  const now = Date.now();
  const scored = codes.map((code) => {
    const st = stateMap.get(code);
    const nextRetryAt = st?.next_retry_at ? new Date(st.next_retry_at).getTime() : 0;
    const lastAttemptAt = st?.last_attempt_at ? new Date(st.last_attempt_at).getTime() : 0;
    const cooldown = !force && (nextRetryAt > now || (lastAttemptAt && now - lastAttemptAt < COURSE_COOLDOWN_MS));
    return { code, cooldown, lastAttemptAt, nextRetryAt };
  });
  const eligible = scored.filter((s) => !s.cooldown).sort((a, b) => a.lastAttemptAt - b.lastAttemptAt);
  const source = eligible.length > 0 ? eligible : (force ? scored.sort((a, b) => a.lastAttemptAt - b.lastAttemptAt) : []);
  return source.slice(0, maxCodes).map((s) => s.code);
}

export async function syncCoursePapersFromKlok(
  courseCode: string,
  courseId?: string | null,
  userId?: string | null,
  options?: { force?: boolean }
): Promise<CourseSyncStats> {
  const cleanCode = (courseCode || '').toUpperCase().trim();
  const normalizedCode = cleanCode.replace(/[^A-Z0-9]/g, '');
  const empty: CourseSyncStats = { code: normalizedCode || cleanCode, totalFound: 0, newlyIngested: 0, skippedExisting: 0, downloads: 0, klokErrors: 0, rateLimited: false, status: 'ok' };
  if (!normalizedCode) return empty;

  const supabase = getServiceSupabase();
  if (!supabase) return { ...empty, status: 'error', klokErrors: 1 };

  const now = Date.now();
  const stateMap = await getSyncStateMap(supabase, [normalizedCode]);
  const state = stateMap.get(normalizedCode);
  const nextRetryAt = state?.next_retry_at ? new Date(state.next_retry_at).getTime() : 0;
  const lastAttemptAt = state?.last_attempt_at ? new Date(state.last_attempt_at).getTime() : 0;
  if (!options?.force) {
    if (nextRetryAt > now) return { ...empty, status: 'cooldown' };
    if (lastAttemptAt && now - lastAttemptAt < COURSE_COOLDOWN_MS) return { ...empty, status: 'cooldown' };
  }

  await upsertSyncState(supabase, normalizedCode, { last_attempt_at: new Date().toISOString(), last_status: 'running', last_error: null });

  const stats: CourseSyncStats = { ...empty, code: normalizedCode };
  try {
    // Sequential metadata lookups to avoid KLOK bursts.
    const queries = Array.from(new Set([cleanCode, normalizedCode]));
    const allItems: any[] = [];
    const seenIds = new Set<string>();

    for (const q of queries) {
      const result = await fetchKlokPapersDetailed(q);
      if (!result.ok) {
        stats.klokErrors++;
        if (result.rateLimited) {
          stats.rateLimited = true;
          const cooldownMs = result.retryAfterMs ?? RATE_LIMIT_COOLDOWN_MS;
          await upsertSyncState(supabase, normalizedCode, {
            last_status: 'rate_limited',
            last_error: result.error || 'rate_limited',
            consecutive_failures: Number(state?.consecutive_failures || 0) + 1,
            next_retry_at: new Date(Date.now() + cooldownMs).toISOString(),
            papers_found: stats.totalFound,
            papers_ingested: stats.newlyIngested,
          });
          console.warn('[KLOK sync] rate limited', { code: normalizedCode, status: result.status, cooldownMs });
          return { ...stats, status: 'rate_limited' };
        }
        continue;
      }

      for (const item of result.items) {
        const id = String(item?.id || '');
        if (!id || seenIds.has(id)) continue;
        seenIds.add(id);
        allItems.push(item);
      }
      await sleep(150);
    }

    stats.totalFound = allItems.length;
    if (allItems.length === 0) {
      await upsertSyncState(supabase, normalizedCode, {
        last_success_at: new Date().toISOString(),
        last_status: stats.klokErrors ? 'partial_error' : 'ok',
        last_error: stats.klokErrors ? 'metadata_fetch_errors' : null,
        papers_found: 0,
        papers_ingested: 0,
        consecutive_failures: stats.klokErrors ? Number(state?.consecutive_failures || 0) + 1 : 0,
        next_retry_at: stats.klokErrors ? new Date(Date.now() + FAILURE_COOLDOWN_MS).toISOString() : null,
      });
      return { ...stats, status: stats.klokErrors ? 'partial_error' : 'ok' };
    }

    let downloads = 0;
    for (const item of allItems.slice(0, MAX_ITEMS_PER_COURSE)) {
      const rawName = item.name || item.filename || item.title || item.id || '';
      const cleanTitle = normalizePastPaperTitle(rawName);
      const detectedCode = extractCourseCode(cleanTitle);

      const cleanDetect = (detectedCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const cleanTitleNorm = cleanTitle.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const matches =
        cleanDetect === normalizedCode ||
        cleanTitleNorm.includes(normalizedCode) ||
        (cleanDetect.length >= 4 && normalizedCode.includes(cleanDetect));
      if (!matches) continue;

      // Cheap existence check by klok_id before ingest/download.
      if (item?.id) {
        try {
          const { data: existingById } = await supabase
            .from('past_papers')
            .select('id, past_paper_pages!past_paper_pages_past_paper_id_fkey(id)')
            .eq('klok_id', String(item.id))
            .limit(1)
            .maybeSingle();
          const hasFile = Array.isArray((existingById as any)?.past_paper_pages) && (existingById as any).past_paper_pages.length > 0;
          if (existingById?.id && hasFile) {
            stats.skippedExisting++;
            continue;
          }
        } catch { /* continue to ingest path */ }
      }

      if (downloads >= MAX_NEW_DOWNLOADS_PER_COURSE) break;

      const res = await ensurePaperIngested(
        item,
        { id: courseId || null, course_code: cleanCode, title: cleanTitle },
        userId || null
      );

      if (res.rateLimited) {
        stats.rateLimited = true;
        stats.klokErrors++;
        await upsertSyncState(supabase, normalizedCode, {
          last_status: 'rate_limited',
          last_error: res.error || 'rate_limited',
          consecutive_failures: Number(state?.consecutive_failures || 0) + 1,
          next_retry_at: new Date(Date.now() + RATE_LIMIT_COOLDOWN_MS).toISOString(),
          papers_found: stats.totalFound,
          papers_ingested: stats.newlyIngested,
        });
        console.warn('[KLOK sync] download rate limited', { code: normalizedCode, error: res.error });
        return { ...stats, status: 'rate_limited' };
      }

      if (res.status === 'ingested') {
        stats.newlyIngested++;
        downloads++;
        stats.downloads = downloads;
        await sleep(250);
      } else if (res.status === 'existing') {
        stats.skippedExisting++;
      } else if (res.status === 'error') {
        stats.klokErrors++;
      }
    }

    await upsertSyncState(supabase, normalizedCode, {
      last_success_at: new Date().toISOString(),
      last_status: stats.rateLimited ? 'rate_limited' : (stats.klokErrors ? 'partial_error' : 'ok'),
      last_error: stats.klokErrors ? 'partial_errors' : null,
      papers_found: stats.totalFound,
      papers_ingested: stats.newlyIngested,
      consecutive_failures: 0,
      next_retry_at: null,
    });

    console.log('[KLOK sync] course done', { code: normalizedCode, found: stats.totalFound, ingested: stats.newlyIngested, skipped: stats.skippedExisting, downloads: stats.downloads, errors: stats.klokErrors });
    return { ...stats, status: stats.klokErrors ? 'partial_error' : 'ok' };
  } catch (err: any) {
    console.warn(`[syncCoursePapersFromKlok] Sync error for ${cleanCode}:`, err?.message || err);
    await upsertSyncState(supabase, normalizedCode, {
      last_status: 'error',
      last_error: err?.message || 'sync_error',
      consecutive_failures: Number(state?.consecutive_failures || 0) + 1,
      next_retry_at: new Date(Date.now() + FAILURE_COOLDOWN_MS).toISOString(),
      papers_found: stats.totalFound,
      papers_ingested: stats.newlyIngested,
    });
    return { ...stats, status: 'error', klokErrors: stats.klokErrors + 1 };
  }
}


export async function syncCoursePapersFromKlokWithLock(
  courseCode: string,
  opts?: { courseId?: string | null; userId?: string | null; force?: boolean; owner?: string }
): Promise<{ locked: boolean; lockOwner?: string | null; lockUntil?: string | null; result?: CourseSyncStats; durationMs: number }> {
  const started = Date.now();
  const supabase = getServiceSupabase();
  if (!supabase) return { locked: false, durationMs: Date.now() - started, result: { code: courseCode, totalFound: 0, newlyIngested: 0, skippedExisting: 0, downloads: 0, klokErrors: 1, rateLimited: false, status: 'error' } };
  const owner = opts?.owner || `sync-${courseCode}-${Date.now()}`;
  const lock = await acquireSyncLock(supabase, owner);
  if (!lock.acquired) {
    return { locked: true, lockOwner: lock.lockedBy, lockUntil: lock.lockedUntil, durationMs: Date.now() - started };
  }
  try {
    const result = await syncCoursePapersFromKlok(courseCode, opts?.courseId ?? null, opts?.userId ?? null, { force: opts?.force });
    return { locked: false, result, durationMs: Date.now() - started };
  } finally {
    await releaseSyncLock(supabase, owner);
  }
}
export async function syncAllBankPapers(opts?: {
  maxCodes?: number;
  includeCoreCodes?: boolean;
  force?: boolean;
  owner?: string;
}): Promise<SyncSummary> {
  const started = Date.now();
  const supabase = getServiceSupabase();
  const empty: SyncSummary = { checkedCodes: [], totalFound: 0, newlyIngested: 0, skippedExisting: 0, downloads: 0, klokErrors: 0, rateLimited: false, locked: false, durationMs: 0, codeResults: [] };
  if (!supabase) return { ...empty, durationMs: Date.now() - started, klokErrors: 1 };

  const owner = opts?.owner || `sync-${Date.now()}`;
  const lock = await acquireSyncLock(supabase, owner);
  if (!lock.acquired) {
    return {
      ...empty,
      locked: true,
      lockOwner: lock.lockedBy,
      lockUntil: lock.lockedUntil,
      durationMs: Date.now() - started,
    };
  }

  try {
    const { data: courses } = await supabase
      .from('courses')
      .select('course_code')
      .not('course_code', 'is', null);

    const codeSet = new Set<string>();
    if (opts?.includeCoreCodes) {
      // Keep this small and opt-in only.
      for (const c of ['BCPC101', 'BCPC102', 'BCPC201', 'BCPC203']) codeSet.add(c);
    }
    for (const row of courses || []) {
      if (row.course_code) {
        const norm = String(row.course_code).toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (norm.length >= 4) codeSet.add(norm);
      }
    }

    const maxCodes = Math.max(1, Math.min(opts?.maxCodes ?? DEFAULT_MAX_CODES, HARD_MAX_CODES));
    const allCodes = Array.from(codeSet);
    const stateMap = await getSyncStateMap(supabase, allCodes);
    const selected = pickCodesForRun(allCodes, stateMap, maxCodes, Boolean(opts?.force));

    const summary: SyncSummary = {
      checkedCodes: selected,
      totalFound: 0,
      newlyIngested: 0,
      skippedExisting: 0,
      downloads: 0,
      klokErrors: 0,
      rateLimited: false,
      locked: false,
      durationMs: 0,
      codeResults: [],
    };

    console.log('[KLOK sync] start batch', { selected, maxCodes, totalCandidates: allCodes.length, owner });

    // Concurrency = 1 (sequential) to protect KLOK and local CPU/bandwidth.
    for (const code of selected) {
      const result = await syncCoursePapersFromKlok(code, null, null, { force: opts?.force });
      summary.codeResults.push(result);
      summary.totalFound += result.totalFound;
      summary.newlyIngested += result.newlyIngested;
      summary.skippedExisting += result.skippedExisting;
      summary.downloads += result.downloads;
      summary.klokErrors += result.klokErrors;
      summary.rateLimited = summary.rateLimited || result.rateLimited;

      // Global backoff: stop the batch if KLOK is rate-limiting / unavailable.
      if (result.rateLimited) {
        console.warn('[KLOK sync] stopping batch due to rate limit', { code });
        break;
      }
    }

    summary.durationMs = Date.now() - started;
    console.log('[KLOK sync] batch done', { ...summary, codeResults: undefined, codes: summary.checkedCodes });
    return summary;
  } catch (err: any) {
    console.error('[syncAllBankPapers] Fatal error:', err);
    return { ...empty, durationMs: Date.now() - started, klokErrors: 1 };
  } finally {
    await releaseSyncLock(supabase, owner);
  }
}
