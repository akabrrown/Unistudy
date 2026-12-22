'use client';

import { useState, useEffect } from 'react';
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardDescription,
} from '@/components/ui/card';
import {
  Input,
} from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/server';

function useAdmin() {
  const [admin, setAdmin] = useState<boolean | null>(null);
  useEffect(() => {
    async function init() {
      const supabase = createClient();
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();
      if (userError || !user) return setAdmin(false);
      const { data: profile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .single();
      setAdmin(profile?.role === 'admin');
    }
    init();
  }, []);
  return admin;
}

export default function AdminTokensPage() {
  const admin = useAdmin();
  if (admin === null) return <p>Loading admin status…</p>;
  if (!admin) return <p>Unauthorized</p>;

  const [credits, setCredits] = useState(10);
  const [maxUses, setMaxUses] = useState(1);
  const [expiryDays, setExpiryDays] = useState<number | null>(null);
  const [token, setToken] = useState('');

  // Simple token generator – 8 uppercase alphanum chars, prefixed UPD‑
  function makeToken(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let result = '';
    for (let i = 0; i < 8; i++) result += chars[Math.floor(Math.random() * chars.length)];
    return `UPD-${result}`;
  }

  const generate = async () => {
    const supabase = createClient();
    const newToken = makeToken();
    const { error } = await supabase
      .from('admin_tokens')
      .insert({
        token: newToken,
        credits,
        max_uses: maxUses,
        expires_at:
          expiryDays !== null ? new Date(Date.now() + expiryDays * 86400000) : null,
      });
    if (error) {
      toast.error(error.message);
      return;
    }
    setToken(newToken);
    toast.success(`Token "${newToken}" generated – +${credits} credits`);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Create Redeem Token</CardTitle>
        <CardDescription>
          Fill the form and press “Generate Token”. The admin (you) will see the token string
          to give to students. Students will use it in **Settings → Redeem Token**.
        </CardDescription>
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

        <Button onClick={generate} disabled={!!token}>
          {token ? 'Token already generated' : 'Generate Token'}
        </Button>

        {token && (
          <div className="mt-3 p-3 rounded-xl bg-muted/30">
            <strong>Token code:</strong> <code className="font-mono break-all">{token}</code>
            <br />
            <small>
              +{credits} AI‑credits{' '}
              {maxUses > 1 ? ` (usable ${maxUses} times)` : ''}
              {expiryDays && ` (expires in ${expiryDays} days)`}
            </small>
          </div>
        )}
      </CardContent>
    </Card>
  );
}