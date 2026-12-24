import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { normalizePastPaperTitle, extractCourseCode } from '@/lib/past-papers/titleNormalizer';

/**
 * UPSA-Virtual past-questions archive client.
 *
 * Design goals (polite, non-bot-like):
 * - One Moodle login per warm instance, reused until expiry (never per request).
 * - The folder listing is read rarely and persisted to `moodle_paper_index`;
 *   searches hit Supabase only.
 * - File downloads happen only for sync runs that already passed the
 *   single-flight lock and per-course caps, and are spaced out sequentially.
 * - No parallel scraping, no retry storms: failures set a cooldown.
 */

const MOODLE_BASE = (process.env.UPSA_MOODLE_BASE_URL || 'https://join.upsavirtual.site').replace(/\/$/, '');
const FOLDER_ID = process.env.UPSA_MOODLE_FOLDER_ID || '1669';
const FOLDER_PATH = `/mod/folder/view.php?id=${FOLDER_ID}`;
const USERNAME = process.env.UPSA_MOODLE_USERNAME || '';
const PASSWORD = process.env.UPSA_MOODLE_PASSWORD || '';

const UA = 'UniStudyArchiveSync/1.0 (+https://unistudy.app)';
const SESSION_TTL_MS = 20 * 60 * 1000;
const LOGIN_COOLDOWN_MS = 5 * 60 * 1000;
const DOWNLOAD_SPACING_MS = 800;
const INDEX_MAX_AGE_MS = 24 * 60 * 60 * 1000;

let cookieJar = new Map<string, string>();
let sessionExpiresAt = 0;
let loginInFlight: Promise<boolean> | null = null;
let loginBlockedUntil = 0;
let lastDownloadAt = 0;

export function isArchiveSourceEnabled(): boolean {
  return Boolean(USERNAME && PASSWORD);
}

export function getServiceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function saveCookies(res: Response) {
  const list = typeof (res.headers as any).getSetCookie === 'function' ? (res.headers as any).getSetCookie() : [];
  for (const c of list as string[]) {
    const pair = c.split(';')[0];
    const i = pair.indexOf('=');
    if (i > 0) cookieJar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
}

function cookieHeader() {
  return [...cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

async function moodleFetch(url: string, init: RequestInit = {}) {
  const res = await fetch(url, {
    redirect: 'manual',
    ...init,
    headers: {
      Cookie: cookieHeader(),
      'User-Agent': UA,
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(45000),
  });
  saveCookies(res);
  return res;
}

function isLoginRedirect(res: Response): boolean {
  const loc = res.headers.get('location') || '';
  return res.status >= 300 && res.status < 400 && loc.includes('/login/');
}

async function doLogin(): Promise<boolean> {
  if (!isArchiveSourceEnabled()) return false;
  if (Date.now() < loginBlockedUntil) return false;

  cookieJar = new Map();
  const loginPage = await moodleFetch(`${MOODLE_BASE}/login/index.php?wantsurl=${encodeURIComponent(MOODLE_BASE + FOLDER_PATH)}`);
  const html = await loginPage.text();
  const tokenMatch =
    html.match(/name="logintoken"[^>]*value="([^"]+)"/) ||
    html.match(/value="([^"]+)"[^>]*name="logintoken"/);
  if (!tokenMatch) {
    console.warn('[upsaArchive] login page has no logintoken');
    loginBlockedUntil = Date.now() + LOGIN_COOLDOWN_MS;
    return false;
  }

  const body = new URLSearchParams({
    anchor: '',
    username: USERNAME,
    password: PASSWORD,
    logintoken: tokenMatch[1],
  });
  const res = await moodleFetch(`${MOODLE_BASE}/login/index.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const loc = res.headers.get('location') || '';
  if (res.status >= 300 && res.status < 400 && !loc.includes('/login/')) {
    sessionExpiresAt = Date.now() + SESSION_TTL_MS;
    return true;
  }

  // The POST often lands back on /login/index.php with a testcookie redirect
  // even on success; verify by requesting the folder.
  const check = await moodleFetch(MOODLE_BASE + FOLDER_PATH);
  if (!isLoginRedirect(check)) {
    sessionExpiresAt = Date.now() + SESSION_TTL_MS;
    return true;
  }

  console.warn('[upsaArchive] login failed (still redirected to login)');
  loginBlockedUntil = Date.now() + LOGIN_COOLDOWN_MS;
  return false;
}

async function ensureSession(): Promise<boolean> {
  if (cookieJar.size > 0 && Date.now() < sessionExpiresAt) return true;
  if (!loginInFlight) {
    loginInFlight = doLogin().finally(() => {
      loginInFlight = null;
    });
  }
  return loginInFlight;
}

interface ArchiveEntry {
  file_url: string;
  filename: string;
  level: string | null;
  academic_year: string | null;
  normalized_code: string | null;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function parseFolderListing(html: string): ArchiveEntry[] {
  const entries: ArchiveEntry[] = [];
  const seen = new Set<string>();
  const anchorRe = /<a[^>]+href="([^"]*pluginfile\.php[^"]*)"[^>]*>([\s\S]*?)<\/a>/g;
  let match: RegExpExecArray | null;
  while ((match = anchorRe.exec(html)) !== null) {
    const fileUrl = decodeEntities(match[1]);
    if (seen.has(fileUrl)) continue;
    seen.add(fileUrl);

    const anchorText = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const pathPart = fileUrl.split('/mod_folder/content/')[1] || '';
    const segments = pathPart.split('/').filter(Boolean).map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
    const fileNameFromPath = segments[segments.length - 1] || '';
    const filename = anchorText || fileNameFromPath || 'Past Paper';
    const level = segments.find((s) => /^DegLevel\d+$/i.test(s)) || null;
    const academicYear = segments.find((s) => /^\d{4}-\d{4}$/.test(s)) || null;
    const detected = extractCourseCode(normalizePastPaperTitle(filename));

    entries.push({
      file_url: fileUrl,
      filename,
      level,
      academic_year: academicYear,
      normalized_code: detected ? detected.toUpperCase().replace(/[^A-Z0-9]/g, '') : null,
    });
  }
  return entries;
}

export async function refreshArchiveIndex(): Promise<{
  success: boolean;
  total: number;
  upserted: number;
  error?: string;
  durationMs: number;
}> {
  const started = Date.now();
  const supabase = getServiceClient();
  if (!supabase) return { success: false, total: 0, upserted: 0, error: 'missing_service_supabase', durationMs: 0 };
  if (!isArchiveSourceEnabled()) return { success: false, total: 0, upserted: 0, error: 'missing_moodle_credentials', durationMs: 0 };

  try {
    if (!(await ensureSession())) {
      return { success: false, total: 0, upserted: 0, error: 'login_failed', durationMs: Date.now() - started };
    }

    let res = await moodleFetch(MOODLE_BASE + FOLDER_PATH);
    if (isLoginRedirect(res)) {
      sessionExpiresAt = 0;
      if (!(await ensureSession())) {
        return { success: false, total: 0, upserted: 0, error: 'login_failed', durationMs: Date.now() - started };
      }
      res = await moodleFetch(MOODLE_BASE + FOLDER_PATH);
    }

    if (!res.ok) {
      return { success: false, total: 0, upserted: 0, error: `moodle_http_${res.status}`, durationMs: Date.now() - started };
    }

    const entries = parseFolderListing(await res.text());
    if (entries.length === 0) {
      return { success: false, total: 0, upserted: 0, error: 'no_files_parsed', durationMs: Date.now() - started };
    }

    let upserted = 0;
    const BATCH = 200;
    for (let i = 0; i < entries.length; i += BATCH) {
      const batch = entries.slice(i, i + BATCH).map((e) => ({ ...e, updated_at: new Date().toISOString() }));
      const { error } = await supabase.from('moodle_paper_index').upsert(batch, { onConflict: 'file_url' });
      if (error) {
        console.warn('[upsaArchive] index upsert warning:', error.message);
        return { success: false, total: entries.length, upserted, error: error.message, durationMs: Date.now() - started };
      }
      upserted += batch.length;
    }

    return { success: true, total: entries.length, upserted, durationMs: Date.now() - started };
  } catch (err: any) {
    console.warn('[upsaArchive] refresh error:', err?.message || err);
    return { success: false, total: 0, upserted: 0, error: err?.message || 'refresh_failed', durationMs: Date.now() - started };
  }
}

export async function getArchiveIndexStatus(): Promise<{
  count: number;
  lastUpdated: string | null;
  stale: boolean;
}> {
  const supabase = getServiceClient();
  if (!supabase) return { count: 0, lastUpdated: null, stale: true };
  const { count } = await supabase
    .from('moodle_paper_index')
    .select('*', { count: 'exact', head: true });
  const { data: latest } = await supabase
    .from('moodle_paper_index')
    .select('updated_at')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const lastUpdated = latest?.updated_at ?? null;
  const stale = !lastUpdated || Date.now() - new Date(lastUpdated).getTime() > INDEX_MAX_AGE_MS;
  return { count: count ?? 0, lastUpdated, stale };
}

function encodePaperId(fileUrl: string): string {
  return Buffer.from(fileUrl, 'utf8').toString('base64url');
}

function decodePaperId(paperId: string): string | null {
  try {
    const url = Buffer.from(paperId, 'base64url').toString('utf8');
    // SSRF guard: only allow URLs inside the configured Moodle archive.
    if (!url.startsWith(MOODLE_BASE + '/pluginfile.php/')) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * Builds the PostgREST filter for an archive search. Course-code lookups must
 * match the exact normalized code (plus filename spelling variants) — a short
 * 4-character prefix wildcard matches every course in that faculty and pushes
 * the requested papers off the page.
 */
export function buildArchiveSearchQuery(query?: string): string {
  const q = (query || '').trim();
  if (!q) return '';
  const code = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const spaced = q.toUpperCase().replace(/[,()]/g, '');
  if (/^[A-Z]{2,5}\d{3}$/.test(code)) {
    return `normalized_code.eq.${code},filename.ilike.%${spaced}%`;
  }
  return `filename.ilike.%${spaced}%`;
}

/**
 * Past-paper search over the local archive index (no Moodle traffic).
 */
export async function searchArchivePapers(query?: string): Promise<any[]> {
  const supabase = getServiceClient();
  if (!supabase) return [];

  let request = supabase
    .from('moodle_paper_index')
    .select('file_url, filename, academic_year, level, normalized_code')
    .order('academic_year', { ascending: false })
    .limit(50);

  const filter = buildArchiveSearchQuery(query);
  if (filter) {
    request = request.or(filter);
  }

  const { data, error } = await request;
  if (error) {
    console.warn('[upsaArchive] search warning:', error.message);
    return [];
  }

  return (data || []).map((row) => ({
    id: encodePaperId(row.file_url),
    name: row.filename,
    title: row.filename,
    year: row.academic_year ? row.academic_year.split('-')[0] : undefined,
    level: row.level,
    course_code: row.normalized_code,
    source: 'upsa_archive',
  }));
}

/**
 * Download one paper from Moodle with the shared session, spaced out so a
 * sync run stays gentle. Returns null on failure.
 */
export async function downloadArchivePaper(paperId: string): Promise<{ buffer: Buffer; filename: string } | null> {
  const fileUrl = decodePaperId(paperId);
  if (!fileUrl) return null;
  if (!(await ensureSession())) return null;

  // Politeness: space downloads out (single-flight lock already serialises runs).
  const wait = DOWNLOAD_SPACING_MS - (Date.now() - lastDownloadAt);
  if (wait > 0) await sleep(wait);
  lastDownloadAt = Date.now();

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await moodleFetch(fileUrl);
      if (isLoginRedirect(res)) {
        sessionExpiresAt = 0;
        if (!(await ensureSession())) return null;
        continue;
      }
      if (!res.ok) {
        console.warn('[upsaArchive] download http:', res.status);
        return null;
      }
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length === 0) return null;
      const isPdf = buffer.subarray(0, 5).toString() === '%PDF-';
      if (!isPdf && !/\.(png|jpe?g)$/i.test(fileUrl)) {
        console.warn('[upsaArchive] downloaded content is not a PDF');
        return null;
      }
      const filename = decodeURIComponent(fileUrl.split('/').pop() || 'past-paper.pdf');
      return { buffer, filename };
    } catch (err: any) {
      console.warn('[upsaArchive] download error:', err?.message || err);
      return null;
    }
  }
  return null;
}
