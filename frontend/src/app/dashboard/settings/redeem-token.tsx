'use client';

import { useState } from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';

export default function RedeemToken() {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const supabase = createClient();

  const redeem = async () => {
    if (!code.trim()) {
      toast.error('Enter a token code');
      return;
    }
    setLoading(true);
    // Get the current user id first
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      toast.error('User not authenticated');
      setLoading(false);
      return;
    }
    const { error } = await supabase.rpc('redeem_token_credit', {
      p_token: code,
      p_user_id: user.id,
    });
    setLoading(false);

    if (error?.message) {
      toast.error(error.message);
    } else {
      toast.success('Credits added to your account!');
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Redeem AI‑Credit Token</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground">
          Enter the token code you received from an administrator. Each token adds the
          specified number of AI‑compute credits to your wallet.
        </p>

        <Input
          placeholder="UPD‑XXXXXXXX"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          disabled={loading}
          className="h-10"
        />

        <Button disabled={loading} onClick={redeem} className="w-full">
          {loading ? 'Redeeming…' : 'Redeem Token'}
        </Button>
      </CardContent>
    </Card>
  );
}