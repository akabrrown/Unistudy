'use client';

import { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { AdminMetricCard } from '@/components/admin/AdminMetricCard';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

interface ProviderConfig {
  id: string;
  label: string;
  env: string;
  configured: boolean;
  dbKeys: number;
  models: readonly string[];
}

interface CheckResult {
  provider: string;
  label: string;
  configured: boolean;
  ok: boolean | null;
  latencyMs?: number;
  detail?: string;
  availableModels?: string[];
  staleModels?: string[];
  meta?: Record<string, string | number>;
}

const STATUS_STYLES = {
  ok: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  fail: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30',
  missing: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30',
  untested: 'bg-muted text-muted-foreground border-border',
} as const;

function tone(result: CheckResult | undefined): keyof typeof STATUS_STYLES {
  if (!result) return 'untested';
  if (!result.configured) return 'missing';
  if (result.ok === true) return 'ok';
  if (result.ok === false) return 'fail';
  return 'untested';
}

function StatusBadge({ result }: { result?: CheckResult }) {
  const t = tone(result);
  const label =
    t === 'ok' ? 'healthy' : t === 'fail' ? 'failing' : t === 'missing' ? 'not configured' : 'not tested';
  return (
    <Badge variant="outline" className={cn('text-[10px] font-mono uppercase', STATUS_STYLES[t])}>
      {label}
    </Badge>
  );
}

export function DiagnosticsClient() {
  const [config, setConfig] = useState<{ paperSource: string; providers: ProviderConfig[] } | null>(null);
  const [results, setResults] = useState<Map<string, CheckResult>>(new Map());
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [running, setRunning] = useState(false);
  const [jobs, setJobs] = useState<any>(null);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [retryingJobs, setRetryingJobs] = useState(false);

  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/diagnostics', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to load configuration');
      setConfig({ paperSource: data.paperSource, providers: data.providers || [] });
    } catch (err: any) {
      toast.error(err.message || 'Failed to load configuration');
    } finally {
      setLoadingConfig(false);
    }
  }, []);

  const runChecks = async () => {
    if (running) return;
    setRunning(true);
    try {
      const res = await fetch('/api/admin/diagnostics', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Health checks failed');
      const map = new Map<string, CheckResult>();
      for (const r of (data.results || []) as CheckResult[]) map.set(r.provider, r);
      setResults(map);
      setCheckedAt(data.checkedAt || new Date().toISOString());
      const failing = (data.results || []).filter((r: CheckResult) => r.configured && r.ok === false);
      if (failing.length > 0) {
        toast.warning(`${failing.length} provider${failing.length > 1 ? 's' : ''} failing: ${failing.map((r: CheckResult) => r.label).join(', ')}`);
      } else {
        toast.success('All configured providers responded');
      }
    } catch (err: any) {
      toast.error(err.message || 'Health checks failed');
    } finally {
      setRunning(false);
    }
  };

  const loadJobs = useCallback(async () => {
    setJobsLoading(true);
    try {
      const res = await fetch('/api/admin/jobs', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to load jobs');
      setJobs(data);
    } catch (err: any) {
      toast.error(err.message || 'Failed to load job queue status');
    } finally {
      setJobsLoading(false);
    }
  }, []);

  const retryFailedJobs = async () => {
    if (retryingJobs) return;
    setRetryingJobs(true);
    try {
      const res = await fetch('/api/admin/jobs/retry-failed', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Retry failed');
      toast.success(`Retried ${data.retried || 0} failed job(s)`);
      await loadJobs();
    } catch (err: any) {
      toast.error(err.message || 'Retry failed');
    } finally {
      setRetryingJobs(false);
    }
  };

  useEffect(() => {
    void loadConfig();
    void loadJobs();
  }, [loadConfig, loadJobs]);

  const providers = config?.providers || [];
  const healthy = [...results.values()].filter((r) => r.configured && r.ok === true).length;
  const failing = [...results.values()].filter((r) => r.configured && r.ok === false).length;
  const stale = [...results.values()].reduce((sum, r) => sum + (r.staleModels?.length || 0), 0);

  return (
    <>
      <AdminPageHeader
        title="System & Keys Health"
        subtitle="Every provider key, the model names in use, and live checks - so you never have to debug blind again."
        actions={
          <Button onClick={runChecks} disabled={running} className="h-9 gap-2 text-xs font-medium cursor-pointer">
            <RefreshCw className={cn('w-3.5 h-3.5', running && 'animate-spin')} />
            {running ? 'Checking…' : 'Run All Checks'}
          </Button>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminMetricCard label="Providers" value={String(providers.length)} subtext="tracked keys & services" icon={KeyRound} />
        <AdminMetricCard label="Healthy" value={String(healthy)} subtext="last live check" icon={CheckCircle2} />
        <AdminMetricCard label="Failing" value={String(failing)} subtext="need attention" icon={XCircle} />
        <AdminMetricCard label="Stale Models" value={String(stale)} subtext="configured but not offered" icon={AlertTriangle} />
      </div>

      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
        <Activity className="w-3.5 h-3.5" />
        <span>Paper source: <strong className="text-foreground uppercase">{config?.paperSource ?? '…'}</strong></span>
        {checkedAt && <span>· last checked {format(new Date(checkedAt), 'MMM d, HH:mm:ss')}</span>}
        {!checkedAt && <span>· press “Run All Checks” for live status</span>}
      </div>

      {loadingConfig ? (
        <div className="grid gap-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-muted/40 animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3">
          {providers.map((p) => {
            const r = results.get(p.id);
            return (
              <Card key={p.id} className="shadow-sm border-border">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <CardTitle className="text-sm font-bold flex items-center gap-2">
                      {p.label}
                      <StatusBadge result={r} />
                      {r?.latencyMs !== undefined && (
                        <span className="text-[10px] font-mono text-muted-foreground">{r.latencyMs} ms</span>
                      )}
                    </CardTitle>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      env: {p.env} · {p.configured ? 'present' : 'missing'}
                      {p.dbKeys > 0 ? ` · ${p.dbKeys} key(s) in DB pool` : ''}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2 text-xs pt-0">
                  {r?.detail && (
                    <p className={cn('font-mono text-[11px] break-words', r.ok === false ? 'text-rose-500' : 'text-muted-foreground')}>
                      {r.detail}
                    </p>
                  )}

                  {r?.meta && Object.keys(r.meta).length > 0 && (
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground font-mono">
                      {Object.entries(r.meta).map(([k, v]) => (
                        <span key={k}>{k}: <strong className="text-foreground">{String(v)}</strong></span>
                      ))}
                    </div>
                  )}

                  {p.models.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {p.models.map((m) => {
                        const isStale = r?.staleModels?.includes(m);
                        return (
                          <span
                            key={m}
                            className={cn(
                              'px-1.5 py-0.5 rounded font-mono text-[10px] border',
                              isStale
                                ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30 line-through'
                                : 'bg-muted/50 text-muted-foreground border-border'
                            )}
                            title={isStale ? 'Configured but not offered by the provider right now' : m}
                          >
                            {m}
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {r?.availableModels && r.availableModels.length > 0 && (
                    <details className="pt-1">
                      <summary className="cursor-pointer text-[11px] text-muted-foreground">
                        {r.availableModels.length} model(s) available live
                      </summary>
                      <div className="flex flex-wrap gap-1 pt-1.5 max-h-32 overflow-y-auto">
                        {r.availableModels.map((m) => (
                          <span key={m} className="px-1.5 py-0.5 rounded bg-muted/40 font-mono text-[10px] text-muted-foreground">
                            {m}
                          </span>
                        ))}
                      </div>
                    </details>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Card className="shadow-sm border-border">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <CardTitle className="text-sm font-bold">Lecture Processing Queue</CardTitle>
              <CardDescription className="text-xs">Background lecture jobs (BullMQ/Redis). No new paid infra.</CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" className="h-8 text-xs cursor-pointer" onClick={() => void loadJobs()} disabled={jobsLoading}>
                <RefreshCw className={cn('w-3.5 h-3.5 mr-1.5', jobsLoading && 'animate-spin')} />
                Refresh
              </Button>
              <Button size="sm" className="h-8 text-xs cursor-pointer bg-[#00004E] text-white hover:bg-[#00004E]/90" onClick={() => void retryFailedJobs()} disabled={retryingJobs || !jobs?.failed}>
                {retryingJobs ? 'Retrying...' : 'Retry failed'}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="flex flex-wrap gap-2">
            <Badge variant="outline" className="font-mono text-[10px]">mode: {jobs?.mode || 'unknown'}</Badge>
            <Badge variant="outline" className={cn('font-mono text-[10px]', jobs?.enabled ? 'bg-emerald-500/10 text-emerald-700 border-emerald-500/30' : 'bg-amber-500/10 text-amber-700 border-amber-500/30')}>
              {jobs?.enabled ? 'queue enabled' : 'queue disabled (inline fallback)'}
            </Badge>
            <Badge variant="outline" className="font-mono text-[10px]">waiting: {jobs?.waiting ?? 0}</Badge>
            <Badge variant="outline" className="font-mono text-[10px]">active: {jobs?.active ?? 0}</Badge>
            <Badge variant="outline" className="font-mono text-[10px]">delayed: {jobs?.delayed ?? 0}</Badge>
            <Badge variant="outline" className={cn('font-mono text-[10px]', (jobs?.failed ?? 0) > 0 ? 'bg-rose-500/10 text-rose-700 border-rose-500/30' : '')}>failed: {jobs?.failed ?? 0}</Badge>
            <Badge variant="outline" className="font-mono text-[10px]">completed: {jobs?.completed ?? 0}</Badge>
          </div>
          {Array.isArray(jobs?.recentFailed) && jobs.recentFailed.length > 0 && (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-foreground">Recent failed jobs</p>
              {jobs.recentFailed.slice(0, 8).map((j: any) => (
                <div key={String(j.id)} className="rounded-md border border-border bg-muted/30 px-2 py-1.5 font-mono text-[10px] text-muted-foreground">
                  <span className="text-foreground">{j.lectureId || j.id}</span>
                  {j.failedReason ? <span> - {String(j.failedReason).slice(0, 140)}</span> : null}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-bold">How to read this page</CardTitle>
          <CardDescription className="text-xs">
            <strong>healthy</strong> = the key is valid and the service answered. <strong>failing</strong> = the key is present but the provider rejected it (expired key, no balance, model retired).
            <strong> not configured</strong> = the env variable is missing. Struck-through model chips are configured in code but no longer offered - update them in <code>shared/constants/aiModels.ts</code>.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-[11px] text-muted-foreground">
          Key values are never shown or returned by this page.
        </CardContent>
      </Card>
    </>
  );
}
