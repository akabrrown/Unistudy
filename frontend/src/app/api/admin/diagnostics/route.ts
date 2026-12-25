import { NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/security/adminGuard';
import { getAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import {
  GEMINI_CANDIDATE_MODELS,
  GROQ_FAST_MODELS,
  GROQ_VISION_MODELS,
  GROQ_SMART_MODELS,
  OPENROUTER_VISION_MODELS,
  MISTRAL_VISION_MODELS,
} from '../../../../../../shared/constants/aiModels';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

interface CheckResult {
  provider: string;
  label: string;
  configured: boolean;
  ok: boolean | null; // null = not tested
  latencyMs?: number;
  detail?: string;
  availableModels?: string[];
  staleModels?: string[];
  meta?: Record<string, string | number>;
}

const TIMEOUT_MS = 12000;

async function timed<T>(fn: () => Promise<T>): Promise<{ value?: T; error?: string; latencyMs: number }> {
  const started = Date.now();
  try {
    const value = await fn();
    return { value, latencyMs: Date.now() - started };
  } catch (err: any) {
    return { error: err?.message || String(err), latencyMs: Date.now() - started };
  }
}

function staleModels(configured: readonly string[], available: string[]): string[] {
  const set = new Set(available);
  return configured.filter((m) => !set.has(m));
}

// GET: static configuration summary (presence only - never key values).
export async function GET() {
  const { error } = await requireAdminApi();
  if (error) return error;

  const supabase = await createClient();
  const { data: dbKeys } = await supabase
    .from('ai_api_keys')
    .select('provider, status')
    .limit(100);

  const providers = [
    { id: 'gemini', label: 'Google Gemini', env: 'GEMINI_API_KEY', models: GEMINI_CANDIDATE_MODELS },
    { id: 'groq', label: 'Groq', env: 'GROQ_API_KEY', models: [...GROQ_SMART_MODELS, ...GROQ_FAST_MODELS, ...GROQ_VISION_MODELS] },
    { id: 'openrouter', label: 'OpenRouter', env: 'OPENROUTER_API_KEY', models: OPENROUTER_VISION_MODELS },
    { id: 'mistral', label: 'Mistral', env: 'MISTRAL_API_KEY', models: MISTRAL_VISION_MODELS },
    { id: 'cloudinary', label: 'Cloudinary (file storage)', env: 'CLOUDINARY_API_KEY', models: [] },
    { id: 'supabase', label: 'Supabase', env: 'SUPABASE_SERVICE_ROLE_KEY', models: [] },
    { id: 'upsa', label: 'UPSA-Virtual archive', env: 'UPSA_MOODLE_USERNAME', models: [] },
    { id: 'elevenlabs', label: 'ElevenLabs (lecture voice)', env: 'ELEVENLABS_API_KEY', models: [] },
  ].map((p) => ({
    ...p,
    configured: Boolean(process.env[p.env]),
    dbKeys: (dbKeys || []).filter((k: any) => k.provider === p.id).length,
  }));

  return NextResponse.json({
    paperSource: 'upsa',
    providers,
  });
}

// POST: run live health checks.
export async function POST() {
  const { error } = await requireAdminApi();
  if (error) return error;

  const results: CheckResult[] = [];

  // --- Gemini (checks primary + backup keys) ---
  {
    const keys = [
      ['primary', process.env.GEMINI_API_KEY],
      ['backup', process.env.GEMINI_API_KEY_BACKUP],
      ['key3', process.env.GEMINI_API_KEY_2],
    ].filter(([, k]) => Boolean(k)) as [string, string][];

    const base: CheckResult = { provider: 'gemini', label: 'Google Gemini', configured: keys.length > 0, ok: null };
    if (keys.length === 0) {
      results.push({ ...base, detail: 'GEMINI_API_KEY is missing' });
    } else {
      const keyStatus: Record<string, string> = {};
      const keyHints: Record<string, string> = {};
      let workingModels: string[] | null = null;
      let firstError: string | undefined;
      let totalLatency = 0;

      for (const [label, key] of keys) {
        // Flag common Vercel paste mistakes without ever exposing key characters.
        const quoted = /^["']|["']$/.test(key);
        const whitespace = /\s/.test(key);
        if (quoted || whitespace) {
          keyHints[`${label}_env`] = quoted
            ? 'value appears quoted - remove surrounding quotes in Vercel'
            : 'value contains whitespace - remove spaces/newlines in Vercel';
        } else if (!/^AQ\.|^AIza/.test(key)) {
          keyHints[`${label}_env`] = 'unexpected key prefix (expected AQ. or AIza)';
        }

        const { value, error: err, latencyMs } = await timed(async () => {
          const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`, {
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          const json = await res.json();
          if (!res.ok) {
            const code = json?.error?.status ? `${json.error.status}: ` : '';
            throw new Error(`HTTP ${res.status} ${code}${json?.error?.message || 'request failed'}`);
          }
          return (json.models || [])
            .filter((m: any) => (m.supportedGenerationMethods || []).includes('generateContent'))
            .map((m: any) => String(m.name).replace('models/', ''));
        });
        totalLatency += latencyMs;
        if (err) {
          keyStatus[label] = `FAILING (${err.slice(0, 90)})`;
          firstError = firstError || `${label}: ${err}`;
        } else {
          keyStatus[label] = `ok (${(value || []).length} models)`;
          if (!workingModels) workingModels = value || [];
        }
      }

      results.push({
        ...base,
        ok: workingModels !== null,
        latencyMs: totalLatency,
        detail:
          workingModels === null
            ? firstError
            : Object.entries(keyStatus)
                .filter(([, s]) => s.startsWith('FAILING'))
                .map(([k, s]) => `${k} key ${s}`)
                .join(' · ') || undefined,
        availableModels: workingModels || [],
        staleModels: workingModels ? staleModels(GEMINI_CANDIDATE_MODELS, workingModels) : [],
        meta: { ...keyStatus, ...keyHints },
      });
    }
  }

  // --- Groq ---
  {
    const key = process.env.GROQ_API_KEY;
    const base: CheckResult = { provider: 'groq', label: 'Groq', configured: Boolean(key), ok: null };
    if (!key) {
      results.push({ ...base, detail: 'GROQ_API_KEY is missing' });
    } else {
      const { value, error: err, latencyMs } = await timed(async () => {
        const res = await fetch('https://api.groq.com/openai/v1/models', {
          headers: { Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error?.message || `HTTP ${res.status}`);
        return (json.data || []).map((m: any) => m.id as string);
      });
      const available = value || [];
      results.push({
        ...base,
        ok: !err,
        latencyMs,
        detail: err,
        availableModels: available,
        staleModels: err ? [] : staleModels([...GROQ_SMART_MODELS, ...GROQ_FAST_MODELS, ...GROQ_VISION_MODELS], available),
      });
    }
  }

  // --- OpenRouter (key endpoint exposes limit/usage, not the key) ---
  {
    const key = process.env.OPENROUTER_API_KEY;
    const base: CheckResult = { provider: 'openrouter', label: 'OpenRouter', configured: Boolean(key), ok: null };
    if (!key) {
      results.push({ ...base, detail: 'OPENROUTER_API_KEY is missing' });
    } else {
      const { value, error: err, latencyMs } = await timed(async () => {
        const res = await fetch('https://openrouter.ai/api/v1/key', {
          headers: { Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error?.message || `HTTP ${res.status}`);
        return json.data || {};
      });
      const meta: Record<string, string | number> = {};
      if (value) {
        if (typeof value.limit === 'number') meta.credit_limit = value.limit;
        if (typeof value.usage === 'number') meta.usage = value.usage;
        if (typeof value.limit_remaining === 'number') meta.remaining = value.limit_remaining;
        if (value.is_free_tier !== undefined) meta.free_tier = String(value.is_free_tier);
      }
      results.push({ ...base, ok: !err, latencyMs, detail: err, meta });
    }
  }

  // --- Mistral ---
  {
    const key = process.env.MISTRAL_API_KEY;
    const base: CheckResult = { provider: 'mistral', label: 'Mistral', configured: Boolean(key), ok: null };
    if (!key) {
      results.push({ ...base, detail: 'MISTRAL_API_KEY is missing' });
    } else {
      const { value, error: err, latencyMs } = await timed(async () => {
        const res = await fetch('https://api.mistral.ai/v1/models', {
          headers: { Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.message || `HTTP ${res.status}`);
        return (json.data || []).map((m: any) => m.id as string);
      });
      const available = value || [];
      results.push({
        ...base,
        ok: !err,
        latencyMs,
        detail: err,
        availableModels: available,
        staleModels: err ? [] : staleModels(MISTRAL_VISION_MODELS, available),
      });
    }
  }

  // --- Cloudinary ---
  {
    const configured = Boolean(process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);
    const base: CheckResult = { provider: 'cloudinary', label: 'Cloudinary (file storage)', configured, ok: null };
    if (!configured) {
      results.push({ ...base, detail: 'CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET missing' });
    } else {
      const { error: err, latencyMs } = await timed(async () => {
        const { v2: cloudinary } = await import('cloudinary');
        cloudinary.config({
          cloud_name: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME,
          api_key: process.env.CLOUDINARY_API_KEY,
          api_secret: process.env.CLOUDINARY_API_SECRET,
        });
        const ping = await cloudinary.api.ping();
        if (ping?.status !== 'ok') throw new Error(`Cloudinary status: ${ping?.status || 'unknown'}`);
      });
      results.push({ ...base, ok: !err, latencyMs, detail: err });
    }
  }

  // --- Supabase ---
  {
    const configured = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
    const base: CheckResult = { provider: 'supabase', label: 'Supabase', configured, ok: null };
    if (!configured) {
      results.push({ ...base, detail: 'Supabase URL / service role key missing' });
    } else {
      const { error: err, latencyMs } = await timed(async () => {
        // Use service-role client: this is an admin-only diagnostics endpoint and
        // the anon SSR client is subject to RLS/cookie context.
        const supabase = getAdminClient();
        const { error: dbErr } = await supabase.from('profiles').select('id', { head: true, count: 'exact' }).limit(1);
        if (dbErr) throw new Error(dbErr.message);
      });
      results.push({ ...base, ok: !err, latencyMs, detail: err });
    }
  }

  // --- UPSA archive (config + index only; no Moodle login from a health check) ---
  {
    const configured = Boolean(process.env.UPSA_MOODLE_USERNAME && process.env.UPSA_MOODLE_PASSWORD);
    const base: CheckResult = { provider: 'upsa', label: 'UPSA-Virtual archive', configured, ok: null };
    if (!configured) {
      results.push({ ...base, detail: 'UPSA_MOODLE_USERNAME / UPSA_MOODLE_PASSWORD missing' });
    } else {
      const { value, error: err, latencyMs } = await timed(async () => {
        // moodle_paper_index is service-role-only (RLS enabled, anon/auth revoked),
        // so this check must use the admin client.
        const supabase = getAdminClient();
        const { count, error: dbErr } = await supabase
          .from('moodle_paper_index')
          .select('*', { count: 'exact', head: true });
        if (dbErr) throw new Error(dbErr.message);
        return count ?? 0;
      });
      results.push({
        ...base,
        ok: !err,
        latencyMs,
        detail: err,
        meta: { indexed_papers: value ?? 0 },
      });
    }
  }

  // --- ElevenLabs (subscription/balance; needs user_read on the key) ---
  {
    const key = process.env.ELEVENLABS_API_KEY;
    const base: CheckResult = { provider: 'elevenlabs', label: 'ElevenLabs (lecture voice)', configured: Boolean(key), ok: null };
    if (!key) {
      results.push({ ...base, detail: 'ELEVENLABS_API_KEY missing (browser voice fallback active)' });
    } else {
      const { value, error: err, latencyMs } = await timed(async () => {
        const res = await fetch('https://api.elevenlabs.io/v1/user/subscription', {
          headers: { 'xi-api-key': key },
          signal: AbortSignal.timeout(15000),
          cache: 'no-store',
        });
        const j = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(
            j?.detail?.code === 'unauthorized'
              ? 'Key lacks user_read permission — enable User: Access on the key'
              : `HTTP ${res.status}`
          );
        }
        return j;
      });
      results.push({
        ...base,
        ok: !err,
        latencyMs,
        detail: err,
        meta: value
          ? { tier: value.tier, characters_used: value.character_count, characters_limit: value.character_limit }
          : undefined,
      });
    }
  }

  return NextResponse.json({
    checkedAt: new Date().toISOString(),
    paperSource: 'upsa',
    results,
  });
}
