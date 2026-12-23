'use client';

import { useState, useEffect } from 'react';
import { format } from 'date-fns';
import { CloudDownload, RefreshCw, ShieldAlert, Database, Archive, Search } from 'lucide-react';
import { toast } from 'sonner';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { AdminMetricCard } from '@/components/admin/AdminMetricCard';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export interface SyncStateRow {
  course_code: string;
  last_status: string | null;
  last_error: string | null;
  papers_found: number;
  papers_ingested: number;
  next_retry_at: string | null;
  last_attempt_at: string | null;
  last_success_at: string | null;
}

interface LockRow {
  name: string;
  locked_until: string | null;
  locked_by: string | null;
}

interface SyncSummary {
  success?: boolean;
  source?: 'klok' | 'upsa';
  mode?: string;
  error?: string;
  courseCode?: string;
  checkedCodes?: string[];
  checkedCoursesCount?: number;
  totalFound?: number;
  newlyIngested?: number;
  skippedExisting?: number;
  downloads?: number;
  klokErrors?: number;
  rateLimited?: boolean;
  locked?: boolean;
  lockUntil?: string | null;
  lockOwner?: string | null;
  durationMs?: number;
  status?: string;
}

function statusTone(status: string | null | undefined): string {
  switch (status) {
    case 'ok':
    case 'metadata_only':
      return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30';
    case 'rate_limited':
      return 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30';
    case 'error':
    case 'partial_error':
      return 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30';
    case 'cooldown':
      return 'bg-muted text-muted-foreground border-border';
    default:
      return 'bg-muted text-muted-foreground border-border';
  }
}

export function PastPapersSyncClient({
  initialStates,
  lock,
  paperCount,
}: {
  initialStates: SyncStateRow[];
  lock: LockRow | null;
  paperCount: number;
}) {
  const [states, setStates] = useState<SyncStateRow[]>(initialStates);
  const [currentLock, setCurrentLock] = useState<LockRow | null>(lock);
  const [totalPapers, setTotalPapers] = useState(paperCount);
  const [courseCode, setCourseCode] = useState('');
  const [maxCodes, setMaxCodes] = useState(3);
  const [force, setForce] = useState(false);
  const [running, setRunning] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [summary, setSummary] = useState<SyncSummary | null>(null);

  // Archive source (own UPSA-Virtual proxy) state
  const [archiveStatus, setArchiveStatus] = useState<{
    count: number;
    lastUpdated: string | null;
    stale: boolean;
    sourceEnabled: boolean;
    paperSource?: 'klok' | 'upsa';
  } | null>(null);
  const [archiveBusy, setArchiveBusy] = useState<'rebuild' | 'search' | 'status' | null>(null);
  const [archiveQuery, setArchiveQuery] = useState('');
  const [archiveSearchResult, setArchiveSearchResult] = useState<{ query: string; count: number; sample: string[] } | null>(null);

  const loadArchiveStatus = async () => {
    setArchiveBusy((b) => b ?? 'status');
    try {
      const res = await fetch('/api/admin/archive', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setArchiveStatus({
          count: data.count ?? 0,
          lastUpdated: data.lastUpdated ?? null,
          stale: Boolean(data.stale),
          sourceEnabled: Boolean(data.sourceEnabled),
          paperSource: data.paperSource === 'upsa' ? 'upsa' : 'klok',
        });
      }
    } finally {
      setArchiveBusy(null);
    }
  };

  useEffect(() => {
    void loadArchiveStatus();
  }, []);

  const rebuildArchiveIndex = async () => {
    if (archiveBusy) return;
    setArchiveBusy('rebuild');
    try {
      const res = await fetch('/api/admin/archive', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Index rebuild failed');
      toast.success(`Archive index rebuilt: ${data.upserted} papers`);
      setArchiveStatus({
        count: data.index?.count ?? data.upserted ?? 0,
        lastUpdated: data.index?.lastUpdated ?? new Date().toISOString(),
        stale: false,
        sourceEnabled: true,
      });
    } catch (err: any) {
      toast.error(err.message || 'Index rebuild failed');
    } finally {
      setArchiveBusy(null);
    }
  };

  const searchArchive = async () => {
    const q = archiveQuery.trim();
    if (!q || archiveBusy) return;
    setArchiveBusy('search');
    try {
      const res = await fetch(`/api/admin/archive?q=${encodeURIComponent(q)}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Search failed');
      setArchiveSearchResult({
        query: data.query ?? q,
        count: data.count ?? 0,
        sample: (data.items ?? []).slice(0, 5).map((i: any) => i.name || i.title || ''),
      });
    } catch (err: any) {
      toast.error(err.message || 'Search failed');
    } finally {
      setArchiveBusy(null);
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      const res = await fetch('/api/admin/past-papers-sync/state', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to refresh state');
      setStates(data.states ?? []);
      setCurrentLock(data.lock ?? null);
      setTotalPapers(data.paperCount ?? totalPapers);
    } catch (err: any) {
      toast.error(err.message || 'Failed to refresh sync state');
    } finally {
      setRefreshing(false);
    }
  };

  const runSync = async () => {
    if (running) return;
    setRunning(true);
    setSummary(null);
    try {
      const code = courseCode.trim();
      const params = new URLSearchParams();
      if (code) {
        params.set('courseCode', code.toUpperCase());
      } else {
        params.set('maxCodes', String(maxCodes));
      }
      if (force) params.set('force', 'true');

      const res = await fetch(`/api/cron/sync-past-papers?${params.toString()}`, {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as SyncSummary;

      if (res.status === 409) {
        setSummary(data);
        toast.warning('A sync is already running. Wait for it to finish.');
        return;
      }
      if (!res.ok) {
        setSummary(data);
        throw new Error(data.error || `Sync failed (${res.status})`);
      }

      setSummary(data);
      const sourceName = data.source === 'upsa' ? 'UPSA-Virtual archive' : 'KLOK';
      if (data.rateLimited) {
        toast.warning(`${sourceName} rate-limited the sync. It backed off and stopped this batch.`);
      } else {
        toast.success(`Sync finished: ${data.newlyIngested ?? 0} new paper(s) ingested`);
      }
      await refresh();
    } catch (err: any) {
      toast.error(err.message || 'Sync failed');
    } finally {
      setRunning(false);
    }
  };

  const lockActive =
    currentLock?.locked_until && new Date(currentLock.locked_until).getTime() > Date.now();

  return (
    <>
      <AdminPageHeader
        title="Past Questions Sync"
        subtitle={`Pull past papers into the central bank via ${archiveStatus?.paperSource === 'upsa' ? 'UPSA-Virtual archive' : 'KLOK'}. Scoped, capped and single-flight so the source and the server stay healthy.`}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={refresh}
            disabled={refreshing}
            className="h-9 gap-2 text-xs font-medium cursor-pointer"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', refreshing && 'animate-spin')} />
            Refresh
          </Button>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminMetricCard label="Papers in Bank" value={totalPapers.toLocaleString()} subtext="past_papers rows" icon={Database} />
        <AdminMetricCard
          label="Sync Lock"
          value={lockActive ? 'Running' : 'Idle'}
          subtext={lockActive ? `until ${format(new Date(currentLock!.locked_until!), 'HH:mm')}` : 'no active run'}
          icon={ShieldAlert}
        />
        <AdminMetricCard
          label="Tracked Courses"
          value={String(states.length)}
          subtext="in sync state"
          icon={CloudDownload}
        />
        <AdminMetricCard
          label="Last Ingested"
          value={String(states.reduce((sum, s) => sum + (s.papers_ingested || 0), 0))}
          subtext="papers across runs"
          icon={RefreshCw}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Run sync */}
        <Card className="lg:col-span-1">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-bold flex items-center gap-2">
              <CloudDownload className="w-4 h-4 text-primary" /> Run Sync
            </CardTitle>
            <CardDescription className="text-xs">
              Leave the course code empty to rotate a small batch of courses, or sync one course immediately.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="sync-course" className="text-xs">Course code (optional)</Label>
              <Input
                id="sync-course"
                placeholder="e.g. BCPC122"
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value.toUpperCase())}
                className="h-9 text-sm font-mono"
              />
            </div>

            {!courseCode.trim() && (
              <div className="space-y-1.5">
                <Label htmlFor="sync-max" className="text-xs">Courses per batch</Label>
                <Input
                  id="sync-max"
                  type="number"
                  min={1}
                  max={10}
                  value={maxCodes}
                  onChange={(e) => setMaxCodes(Math.max(1, Math.min(10, Number(e.target.value) || 3)))}
                  className="h-9 text-sm"
                />
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={force}
                onChange={(e) => setForce(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-border"
              />
              Ignore cooldowns (still capped)
            </label>

            <Button onClick={runSync} disabled={running} className="w-full gap-2">
              {running ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CloudDownload className="w-4 h-4" />}
              {running ? 'Syncing…' : courseCode.trim() ? `Sync ${courseCode.trim()}` : `Sync ${maxCodes} course(s)`}
            </Button>

            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Caps per run: 25 scanned papers / 5 new downloads per course. Overlapping runs return “sync in progress”.
            </p>

            {summary && (
              <div className="rounded-xl border border-border bg-muted/20 p-3 text-[11px] font-mono space-y-1">
                {summary.error ? (
                  <p className="text-amber-600 dark:text-amber-400">{summary.error}</p>
                ) : null}
                {summary.source && <p>source: {summary.source === 'upsa' ? 'UPSA-Virtual archive' : 'KLOK (legacy)'}</p>}
                {summary.mode && <p>mode: {summary.mode}</p>}
                {summary.courseCode && <p>course: {summary.courseCode}</p>}
                {summary.checkedCodes && <p>checked: {summary.checkedCodes.join(', ') || '-'}</p>}
                {typeof summary.totalFound === 'number' && <p>found: {summary.totalFound}</p>}
                {typeof summary.newlyIngested === 'number' && <p>newly ingested: {summary.newlyIngested}</p>}
                {typeof summary.skippedExisting === 'number' && <p>skipped (already banked): {summary.skippedExisting}</p>}
                {typeof summary.downloads === 'number' && <p>downloads: {summary.downloads}</p>}
                {typeof summary.klokErrors === 'number' && <p>{summary.source === 'upsa' ? 'UPSA archive' : 'KLOK'} errors: {summary.klokErrors}</p>}
                {typeof summary.rateLimited === 'boolean' && <p>rate limited: {String(summary.rateLimited)}</p>}
                {typeof summary.durationMs === 'number' && <p>duration: {(summary.durationMs / 1000).toFixed(1)}s</p>}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Sync state */}
        <Card className="lg:col-span-2 overflow-hidden">
          <CardHeader className="pb-3 border-b border-border/60">
            <CardTitle className="text-base font-bold">Per-Course Sync State</CardTitle>
            <CardDescription className="text-xs">
              Cooldowns, last results and retry windows recorded by the sync worker.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {states.length === 0 ? (
              <div className="p-10 text-center text-sm text-muted-foreground">
                No sync runs recorded yet. Press “Run Sync” to start the first one.
              </div>
            ) : (
              <div className="divide-y divide-border/60 max-h-[520px] overflow-y-auto">
                {states.map((s) => (
                  <div key={s.course_code} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold">{s.course_code}</span>
                        <Badge variant="outline" className={cn('text-[10px] uppercase font-mono', statusTone(s.last_status))}>
                          {(s.last_status || 'unknown').replace(/_/g, ' ')}
                        </Badge>
                      </div>
                      <div className="text-[11px] text-muted-foreground flex flex-wrap gap-x-3">
                        <span>found {s.papers_found ?? 0}</span>
                        <span>ingested {s.papers_ingested ?? 0}</span>
                        {s.last_error && <span className="text-rose-500">{s.last_error}</span>}
                        {s.next_retry_at && (
                          <span>retry after {format(new Date(s.next_retry_at), 'MMM d HH:mm')}</span>
                        )}
                      </div>
                    </div>
                    <span className="text-[11px] text-muted-foreground shrink-0">
                      {s.last_attempt_at ? format(new Date(s.last_attempt_at), 'MMM d HH:mm') : '-'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      {/* Archive source (own UPSA-Virtual proxy) */}
      <Card>
        <CardHeader className="pb-3 border-b border-border/60">
          <CardTitle className="text-base font-bold flex items-center gap-2">
            <Archive className="w-4 h-4 text-primary" /> Archive Source (own UPSA-Virtual proxy)
          </CardTitle>
          <CardDescription className="text-xs">
            Your own past-questions endpoint. Index the UPSA archive once, then syncs download from it instead of KLOK (set PAST_PAPER_SOURCE=upsa).
          </CardDescription>
        </CardHeader>
        <CardContent className="p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge
              variant="outline"
              className={cn(
                'font-mono text-[10px] uppercase',
                archiveStatus?.sourceEnabled
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                  : 'bg-muted text-muted-foreground border-border'
              )}
            >
              {archiveStatus?.sourceEnabled ? 'credentials configured' : 'credentials missing'}
            </Badge>
            <span className="text-muted-foreground">
              Indexed papers: <strong className="text-foreground">{archiveStatus?.count ?? '…'}</strong>
            </span>
            {archiveStatus?.lastUpdated && (
              <span className="text-muted-foreground">
                · updated {format(new Date(archiveStatus.lastUpdated), 'MMM d, HH:mm')}
              </span>
            )}
            {archiveStatus?.stale && (
              <Badge variant="outline" className="text-[10px] bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30">
                stale
              </Badge>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <Button onClick={rebuildArchiveIndex} disabled={!!archiveBusy} variant="outline" className="gap-2">
              {archiveBusy === 'rebuild' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
              {archiveBusy === 'rebuild' ? 'Indexing…' : 'Rebuild Index'}
            </Button>
            <div className="flex flex-1 gap-2">
              <Input
                placeholder="Test search e.g. BITM304"
                value={archiveQuery}
                onChange={(e) => setArchiveQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && searchArchive()}
                className="h-9 text-sm font-mono"
              />
              <Button onClick={searchArchive} disabled={!!archiveBusy || !archiveQuery.trim()} variant="secondary" className="gap-2 shrink-0">
                {archiveBusy === 'search' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                Search
              </Button>
            </div>
          </div>

          {archiveSearchResult && (
            <div className="rounded-xl border border-border bg-muted/20 p-3 text-[11px] font-mono space-y-1">
              <p>
                query: {archiveSearchResult.query} · matches: {archiveSearchResult.count}
              </p>
              {archiveSearchResult.count === 0 && <p className="text-muted-foreground">No indexed papers match. Rebuild the index first if it is empty.</p>}
              {archiveSearchResult.sample.map((name, i) => (
                <p key={i} className="truncate">- {name}</p>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
