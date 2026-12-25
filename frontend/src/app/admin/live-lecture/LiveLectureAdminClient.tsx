'use client';

import { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import { RefreshCw, Radio, GraduationCap, AlertTriangle, AudioLines } from 'lucide-react';
import { toast } from 'sonner';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface SessionRow {
  id: string;
  student: string;
  lectureTitle: string;
  slideNumber: number | null;
  completedSlides: number;
  durationSeconds: number;
  finished: boolean;
  createdAt: string;
}

interface CheckpointRow {
  id: string;
  student: string;
  lectureTitle: string;
  slideNumber: number;
  question: string;
  userAnswer: string | null;
  passed: boolean;
  createdAt: string;
}

interface LiveLectureData {
  deployed: boolean;
  voiceConfiguredWeb: boolean;
  elevenlabs?: {
    configured: boolean;
    readable?: boolean;
    tier?: string | null;
    status?: string | null;
    charactersUsed?: number;
    charactersLimit?: number;
    charactersRemaining?: number;
    resetAtUnix?: number | null;
    error?: string;
    hint?: string;
  };
  stats: {
    sessionsTotal: number;
    sessionsToday: number;
    lecturesCompleted: number;
    slidesNarrated: number;
    checkpointsTotal: number;
    checkpointsPassed: number;
    passRate: number;
  };
  sessions: SessionRow[];
  checkpoints: CheckpointRow[];
}

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

function formatWhen(iso: string): string {
  try {
    return format(new Date(iso), 'MMM d, HH:mm');
  } catch {
    return iso;
  }
}

function StatCard({
  icon: Icon,
  label,
  value,
  sub,
}: {
  icon: React.ElementType;
  label: string;
  value: string | number;
  sub?: string;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center gap-2 text-muted-foreground">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E]">
            <Icon size={14} />
          </span>
          <p className="text-[11px] font-bold uppercase tracking-wide">{label}</p>
        </div>
        <p className="mt-2 text-2xl font-bold text-foreground">{value}</p>
        {sub ? <p className="mt-0.5 text-[11px] text-muted-foreground">{sub}</p> : null}
      </CardContent>
    </Card>
  );
}

export function LiveLectureAdminClient() {
  const [data, setData] = useState<LiveLectureData | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/live-lecture', { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as LiveLectureData | null;
      if (!res.ok || !json) throw new Error('Failed to load UniLecture Live stats');
      setData(json);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load UniLecture Live stats');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = data?.stats;
  const eleven = data?.elevenlabs;
  const elevenPct = eleven?.readable && eleven.charactersLimit
    ? Math.min(100, Math.round(((eleven.charactersUsed ?? 0) / eleven.charactersLimit) * 100))
    : 0;

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <AdminPageHeader
        title="UniLecture Live"
        subtitle="AI-narrated lectures: usage, session progress and voice checkpoint results."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
            className="h-9 gap-2 text-xs font-medium cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        }
      />

      {data && !data.deployed && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300">
          <AlertTriangle size={17} className="mt-0.5 shrink-0" />
          <p>
            <strong>Logging tables not deployed yet.</strong> UniLecture Live still plays for
            students, but sessions/checkpoints aren't recorded. Apply
            {' '}<code className="font-mono text-xs">supabase/migrations/20261224_live_lecture.sql</code>
            {' '}in the Supabase SQL editor (project <code className="font-mono text-xs">zkpaplwboqhlikdmsryx</code>),
            then refresh this page.
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard icon={Radio} label="Sessions today" value={stats?.sessionsToday ?? '—'} sub={`total ${stats?.sessionsTotal ?? 0}`} />
        <StatCard icon={AudioLines} label="Slides narrated" value={stats?.slidesNarrated ?? '—'} sub="completed across sessions" />
        <StatCard icon={GraduationCap} label="Checkpoints passed" value={stats ? `${stats.checkpointsPassed}/${stats.checkpointsTotal}` : '—'} sub={stats ? `${stats.passRate}% pass rate` : undefined} />
        <StatCard icon={Radio} label="Lectures finished" value={stats?.lecturesCompleted ?? '—'} sub="sessions reaching the last slide" />
      </div>

      <Card>
        <CardHeader className="pb-3 border-b border-border/60">
          <CardTitle className="text-base font-bold">Voice provider</CardTitle>
          <CardDescription className="text-xs">
            ElevenLabs studio voice is configured on the backend host. The player falls back to
            browser voice automatically when no key is present.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-4 space-y-3">
          <Badge
            variant="outline"
            className={
              data?.voiceConfiguredWeb
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                : 'bg-muted text-muted-foreground border-border'
            }
          >
            {data?.voiceConfiguredWeb ? 'ElevenLabs key present in web env' : 'No ElevenLabs key in web env — browser voice active'}
          </Badge>
          {eleven?.readable ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{(eleven.charactersUsed ?? 0).toLocaleString()} / {(eleven.charactersLimit ?? 0).toLocaleString()} characters</span>
                <span className="font-semibold text-foreground">{elevenPct}% used</span>
              </div>
              <div className="h-2 rounded-full bg-muted overflow-hidden">
                <div className="h-full bg-[#D89A06] transition-all" style={{ width: `${elevenPct}%` }} />
              </div>
              <p className="text-[11px] text-muted-foreground">
                {(eleven.charactersRemaining ?? 0).toLocaleString()} remaining
                {eleven.tier ? ` · Tier ${eleven.tier}` : ''}
                {eleven.status ? ` · ${eleven.status}` : ''}
                {eleven.resetAtUnix ? ` · Resets ${format(new Date(eleven.resetAtUnix * 1000), 'MMM d, yyyy')}` : ''}
              </p>
            </div>
          ) : eleven?.configured ? (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              Balance unreadable ({eleven.error || 'unknown error'}).{' '}
              {eleven.hint || 'Check the key restrictions in the ElevenLabs dashboard.'}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Set ELEVENLABS_API_KEY in Vercel Production env (and on the backend host) to enable
              the studio voice balance reader. Until then the player uses browser voice.
            </p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="overflow-hidden">
          <CardHeader className="pb-3 border-b border-border/60">
            <CardTitle className="text-base font-bold">Recent sessions</CardTitle>
            <CardDescription className="text-xs">Latest live-lecture plays across students.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {!data?.sessions?.length ? (
              <p className="p-4 text-center text-sm text-muted-foreground">
                {loading ? 'Loading…' : 'No sessions recorded yet. Sessions appear after students play a live lecture.'}
              </p>
            ) : (
              <div className="divide-y divide-border/60">
                {data.sessions.map((s) => (
                  <div key={s.id} className="flex items-center gap-3 px-4 py-2.5 text-xs">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-foreground">{s.student}</p>
                      <p className="truncate text-muted-foreground">{s.lectureTitle}</p>
                    </div>
                    <span className="shrink-0 text-muted-foreground">{s.completedSlides} slides</span>
                    <span className="shrink-0 text-muted-foreground">{formatDuration(s.durationSeconds)}</span>
                    <Badge
                      variant="outline"
                      className={
                        s.finished
                          ? 'shrink-0 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 text-[10px] uppercase font-mono'
                          : 'shrink-0 bg-muted text-muted-foreground border-border text-[10px] uppercase font-mono'
                      }
                    >
                      {s.finished ? 'Finished' : 'In progress'}
                    </Badge>
                    <span className="hidden shrink-0 text-muted-foreground sm:block">{formatWhen(s.createdAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader className="pb-3 border-b border-border/60">
            <CardTitle className="text-base font-bold">Recent checkpoints</CardTitle>
            <CardDescription className="text-xs">Voice/text micro-checkpoint attempts and outcomes.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {!data?.checkpoints?.length ? (
              <p className="p-4 text-center text-sm text-muted-foreground">
                {loading ? 'Loading…' : 'No checkpoint attempts yet.'}
              </p>
            ) : (
              <div className="divide-y divide-border/60">
                {data.checkpoints.map((c) => (
                  <div key={c.id} className="px-4 py-2.5 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-foreground">{c.student}</span>
                      <span className="text-muted-foreground">Slide {c.slideNumber}</span>
                      <Badge
                        variant="outline"
                        className={
                          c.passed
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 text-[10px] uppercase font-mono'
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30 text-[10px] uppercase font-mono'
                        }
                      >
                        {c.passed ? 'Passed' : 'Missed'}
                      </Badge>
                      <span className="ml-auto shrink-0 text-muted-foreground">{formatWhen(c.createdAt)}</span>
                    </div>
                    <p className="mt-1 truncate text-muted-foreground" title={c.question}>{c.question}</p>
                    <p className="truncate text-muted-foreground" title={c.userAnswer || ''}>
                      {c.userAnswer ? `“${c.userAnswer}”` : 'Skipped'}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
