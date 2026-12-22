'use client';

import { useCallback, useState } from 'react';
import { format } from 'date-fns';
import { Copy, Check, Gift, Plus, RefreshCw, ShieldOff, Ticket } from 'lucide-react';
import { toast } from 'sonner';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ConfirmActionDialog } from '@/components/ui/confirm-action-dialog';
import { cn } from '@/lib/utils';

export interface AdminTokenRow {
  id: string;
  token: string;
  credits: number;
  max_uses: number;
  current_uses: number;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

function tokenStatus(t: AdminTokenRow): { label: string; tone: string } {
  if (t.revoked_at) return { label: 'Revoked', tone: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30' };
  if (t.expires_at && new Date(t.expires_at).getTime() <= Date.now())
    return { label: 'Expired', tone: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30' };
  if (t.current_uses >= t.max_uses)
    return { label: 'Used up', tone: 'bg-muted text-muted-foreground border-border' };
  return { label: 'Active', tone: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' };
}

export function TokensClient({ initialTokens }: { initialTokens: AdminTokenRow[] }) {
  const [tokens, setTokens] = useState<AdminTokenRow[]>(initialTokens);
  const [credits, setCredits] = useState(10);
  const [maxUses, setMaxUses] = useState(1);
  const [expiryDays, setExpiryDays] = useState('');
  const [generating, setGenerating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [created, setCreated] = useState<{ token: string; credits: number; maxUses: number } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState<AdminTokenRow | null>(null);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch('/api/admin/tokens', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to load tokens');
      setTokens(data.tokens ?? []);
    } catch (err: any) {
      toast.error(err.message || 'Failed to refresh tokens');
    } finally {
      setRefreshing(false);
    }
  }, []);

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const el = document.createElement('textarea');
      el.value = value;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    setCopied(value);
    toast.success('Token copied');
    window.setTimeout(() => setCopied(null), 2000);
  };

  const generate = async () => {
    if (generating) return;
    setGenerating(true);
    try {
      const res = await fetch('/api/admin/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          credits: Number(credits),
          maxUses: Number(maxUses),
          expiryDays: expiryDays.trim() === '' ? undefined : Number(expiryDays),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not generate token');
      setCreated({ token: data.token, credits: data.credits, maxUses: data.max_uses });
      toast.success(`Token created for ${data.credits} credits`);
      await refresh();
    } catch (err: any) {
      toast.error(err.message || 'Could not generate token');
    } finally {
      setGenerating(false);
    }
  };

  const doRevoke = async () => {
    if (!confirmRevoke) return;
    setRevoking(true);
    try {
      const res = await fetch('/api/admin/tokens', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tokenId: confirmRevoke.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not revoke token');
      toast.success('Token revoked');
      setConfirmRevoke(null);
      await refresh();
    } catch (err: any) {
      toast.error(err.message || 'Could not revoke token');
    } finally {
      setRevoking(false);
    }
  };

  return (
    <>
      <AdminPageHeader
        title="Token Management"
        subtitle="Generate redeem codes that top up student AI credits, and keep an eye on what is still active."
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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Generate */}
        <Card className="lg:col-span-1">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-bold flex items-center gap-2">
              <Plus className="w-4 h-4 text-primary" /> Generate Token
            </CardTitle>
            <CardDescription className="text-xs">
              Hand out a code worth a set number of AI credits. Single-use by default.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="token-credits" className="text-xs">Credits</Label>
              <Input
                id="token-credits"
                type="number"
                min={1}
                value={credits}
                onChange={(e) => setCredits(Number(e.target.value) || 1)}
                className="h-9 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="token-max-uses" className="text-xs">Max uses</Label>
              <Input
                id="token-max-uses"
                type="number"
                min={1}
                value={maxUses}
                onChange={(e) => setMaxUses(Number(e.target.value) || 1)}
                className="h-9 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="token-expiry" className="text-xs">
                Expires after (days) <span className="text-muted-foreground">— optional</span>
              </Label>
              <Input
                id="token-expiry"
                type="number"
                min={1}
                placeholder="Never expires"
                value={expiryDays}
                onChange={(e) => setExpiryDays(e.target.value)}
                className="h-9 text-sm"
              />
            </div>

            <Button onClick={generate} disabled={generating} className="w-full gap-2">
              {generating ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Ticket className="w-4 h-4" />}
              {generating ? 'Generating…' : 'Generate Token'}
            </Button>

            {created && (
              <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 space-y-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground font-medium">
                  New token · {created.credits} credits{created.maxUses > 1 ? ` · ${created.maxUses} uses` : ''}
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 font-mono text-sm font-bold text-foreground break-all">
                    {created.token}
                  </code>
                  <Button
                    size="icon"
                    variant="outline"
                    className="h-8 w-8 shrink-0 cursor-pointer"
                    onClick={() => copy(created.token)}
                    aria-label="Copy token"
                  >
                    {copied === created.token ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  </Button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Share this code with the student. It stops working once used up or expired.
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Tokens list */}
        <Card className="lg:col-span-2 overflow-hidden">
          <CardHeader className="pb-3 border-b border-border/60">
            <CardTitle className="text-base font-bold flex items-center gap-2">
              <Gift className="w-4 h-4 text-primary" /> Recent Tokens
            </CardTitle>
            <CardDescription className="text-xs">
              {tokens.length} token{tokens.length === 1 ? '' : 's'} · newest first
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {tokens.length === 0 ? (
              <div className="p-10 text-center text-sm text-muted-foreground">
                No tokens yet. Generate the first one on the left.
              </div>
            ) : (
              <div className="divide-y divide-border/60 max-h-[560px] overflow-y-auto">
                {tokens.map((t) => {
                  const status = tokenStatus(t);
                  return (
                    <div key={t.id} className="p-4 flex items-center gap-3 text-sm hover:bg-muted/20 transition-colors">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <code className="font-mono text-xs font-semibold">{t.token}</code>
                          <Badge variant="outline" className={cn('text-[10px] uppercase font-mono', status.tone)}>
                            {status.label}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-3 text-[11px] text-muted-foreground flex-wrap">
                          <span className="font-semibold text-foreground">{t.credits} cr</span>
                          <span>·</span>
                          <span>{t.current_uses}/{t.max_uses} used</span>
                          <span>·</span>
                          <span>{t.expires_at ? `expires ${format(new Date(t.expires_at), 'MMM d, yyyy')}` : 'no expiry'}</span>
                          <span>·</span>
                          <span>created {format(new Date(t.created_at), 'MMM d, yyyy')}</span>
                        </div>
                      </div>

                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 shrink-0 cursor-pointer"
                        onClick={() => copy(t.token)}
                        aria-label="Copy token"
                      >
                        {copied === t.token ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 shrink-0 text-rose-500 hover:text-rose-600 cursor-pointer"
                        onClick={() => setConfirmRevoke(t)}
                        disabled={!!t.revoked_at}
                        aria-label="Revoke token"
                      >
                        <ShieldOff className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <ConfirmActionDialog
        open={!!confirmRevoke}
        onOpenChange={(open) => !open && setConfirmRevoke(null)}
        title="Revoke this token?"
        description={`${confirmRevoke?.token ?? ''} will stop working immediately. Students who already redeemed it keep their credits.`}
        confirmLabel="Revoke Token"
        loading={revoking}
        onConfirm={doRevoke}
      />
    </>
  );
}
