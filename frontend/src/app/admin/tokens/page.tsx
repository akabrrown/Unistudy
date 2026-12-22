'use client';

import { useState, useEffect } from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

export default function AdminTokensPage() {
  const [credits, setCredits] = useState(10);
  const [maxUses, setMaxUses] = useState(1);
  const [expiryDays, setExpiryDays] = useState<number | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Simple token generator – 8 uppercase alphanum chars, prefixed UPD‑
  function makeToken(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let result = '';
    for (let i = 0; i < 8; i++) result += chars[Math.floor(Math.random() * chars.length)];
    return `UPD-${result}`;
  }

  const generate = async () => {
    const resp = await fetch('/api/admin/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        credits,
        maxUses,
        expiryDays: expiryDays ?? undefined,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      toast.error(data.error || 'Failed to generate token');
      return;
    }
    setToken(data.token);
    setCopied(false);
    toast.success(`Token "${data.token}" generated – +${credits} credits`);
  };

  const copyToClipboard = async () => {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      toast.success('Token copied to clipboard');
    } catch (e) {
      // fallback for older browsers
      const textarea = document.createElement('textarea');
      textarea.value = token;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      toast.success('Token copied to clipboard');
    }
  };

  useEffect(() => {
    // hide copied toast after 2s
    if (copied) {
      const timer = setTimeout(() => setCopied(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [copied]);

  return (
    <Card className="max-w-lg mx-auto p-6">
      <CardHeader>
        <CardTitle>Create Redeem Token</CardTitle>
        <p className="text-sm text-muted-opacity fill-3">
          Fill the form and press “Generate Token”. The admin (you) will see the token string
          to give to students. Students will use it in **Settings → Redeem Token**.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Input
            type="number"
            placeholder="Credits to add"
            value={credits}
            onChange={(e) => setCredits(Number(e.target.value) || 10)}
            className="h-10 text-xs"
          />
          <Input
            type="number"
            placeholder="Max uses (1 = single‑use)"
            value={maxUses}
            onChange={(e) => setMaxUses(Number(e.target.value) || 1)}
            className="h-10 text-xs"
          />
          <Input
            type="number"
            placeholder="Expire after (days, optional)"
            value={expiryDays ?? ''}
            onChange={(e) =>
              setExpiryDays(e.target.value ? Number(e.target.value) : null)
            }
            className="h-10 text-xs"
          />
        </div>

        <Button onClick={generate} disabled={!!token} className="w-full">
          {token ? 'Token already generated' : 'Generate Token'}
        </Button>

        {token && (
          <div className="mt-4 p-3 rounded-xl bg-muted/30">
            <strong className="text-primary">Token code:</strong>
            <code className="font-mono break-all select-none">{token}</code>
            <br />
            <small>
              +{credits} AI‑credits{' '}
              {maxUses > 1 ? ` (usable ${maxUses} times)` : ''}
              {expiryDays && ` (expires in ${expiryDays} days)`}
            </small>
            <div className="mt-3">
              <Button onClick={copyToClipboard} size="sm" className="w-full">
                {copied ? 'Copied!' : 'Copy Token'}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}