'use client';

import { useRef, useState } from 'react';
import { format } from 'date-fns';
import { CheckCircle2, Gift, History, RefreshCw, Ticket, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export interface RedemptionRow {
  id: string;
  success: boolean;
  reason: string | null;
  credits: number | null;
  created_at: string;
}

const ERROR_MESSAGES: Record<string, string> = {
  invalid_token: "That code isn't valid. Double-check it and try again.",
  token_expired: 'This token has expired.',
  token_exhausted: 'This token has already been used up.',
  token_revoked: 'This token was revoked by an administrator.',
  rate_limited: 'Too many attempts. Wait a few minutes and try again.',
  not_authenticated: 'Your session expired. Please sign in again.',
  redeem_failed: 'Could not redeem right now. Please try again.',
};

export function RedeemTokenClient({
  initialBalance,
  recent,
}: {
  initialBalance: number;
  recent: RedemptionRow[];
}) {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [balance, setBalance] = useState(initialBalance);
  const [success, setSuccess] = useState<{ credits: number; balance: number } | null>(null);
  const [history, setHistory] = useState<RedemptionRow[]>(recent);
  const inputRef = useRef<HTMLInputElement>(null);

  const redeem = async () => {
    if (loading) return;
    const trimmed = code.trim().toUpperCase();
    if (!trimmed) {
      setError('Enter the token code first.');
      inputRef.current?.focus();
      return;
    }

    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch('/api/tokens/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: trimmed }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 401) {
        setError(ERROR_MESSAGES.not_authenticated);
        return;
      }
      if (!res.ok || !data?.success) {
        const key = data?.error ?? 'redeem_failed';
        setError(ERROR_MESSAGES[key] ?? ERROR_MESSAGES.redeem_failed);
        inputRef.current?.focus();
        return;
      }

      const added = Number(data.credits_added) || 0;
      const newBalance = Number(data.new_balance) || balance + added;
      setBalance(newBalance);
      setSuccess({ credits: added, balance: newBalance });
      setCode('');
      setHistory((prev) =>
        [
          {
            id: `local-${Date.now()}`,
            success: true,
            reason: null,
            credits: added,
            created_at: new Date().toISOString(),
          },
          ...prev,
        ].slice(0, 5)
      );
      toast.success(`${added} credits added to your wallet`);
    } catch (err: any) {
      setError(err?.message || 'Something went wrong. Try again.');
      inputRef.current?.focus();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Balance strip */}
      <div className="rounded-2xl border border-border/70 bg-card px-5 py-4 flex items-center justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground font-medium">AI Credit Balance</p>
          <p className="text-2xl font-bold text-foreground tabular-nums">{balance.toLocaleString()}</p>
        </div>
        <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
          <Gift className="w-5 h-5" />
        </div>
      </div>

      {/* Redeem card */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-bold flex items-center gap-2">
            <Ticket className="w-4 h-4 text-primary" /> Redeem a Token
          </CardTitle>
          <CardDescription className="text-xs">
            Got a code from your administrator? Enter it below to top up your AI credits.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="redeem-code" className="text-xs font-medium">
              Token code
            </label>
            <Input
              id="redeem-code"
              ref={inputRef}
              placeholder="UPD-XXXXXXXX"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              onKeyDown={(e) => e.key === 'Enter' && !loading && redeem()}
              disabled={loading}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={!!error}
              aria-describedby={error ? 'redeem-error' : undefined}
              className={cn('h-11 font-mono tracking-wider', error && 'border-rose-500 focus-visible:ring-rose-500/30')}
            />
          </div>

          {error && (
            <p id="redeem-error" className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
              <XCircle className="w-3.5 h-3.5 shrink-0" /> {error}
            </p>
          )}

          {success && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-400 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                <strong>+{success.credits} credits</strong> added. New balance:{' '}
                <strong>{success.balance.toLocaleString()}</strong>.
              </span>
            </div>
          )}

          <Button onClick={redeem} disabled={loading} className="w-full h-10 gap-2">
            {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Ticket className="w-4 h-4" />}
            {loading ? 'Redeeming…' : 'Redeem Token'}
          </Button>
        </CardContent>
      </Card>

      {/* Recent activity */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            <History className="w-4 h-4 text-muted-foreground" /> Recent Activity
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {history.length === 0 ? (
            <p className="px-4 pb-4 text-xs text-muted-foreground">No redemptions yet.</p>
          ) : (
            <div className="divide-y divide-border/60">
              {history.map((row) => (
                <div key={row.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant="outline"
                      className={cn(
                        'text-[10px] font-mono uppercase',
                        row.success
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                          : 'bg-muted text-muted-foreground border-border'
                      )}
                    >
                      {row.success ? 'Redeemed' : 'Rejected'}
                    </Badge>
                    <span className="text-muted-foreground">
                      {row.success ? `+${row.credits ?? 0} credits` : row.reason?.replace(/_/g, ' ') || 'Invalid token'}
                    </span>
                  </div>
                  <span className="text-muted-foreground tabular-nums">
                    {format(new Date(row.created_at), 'MMM d, HH:mm')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
