import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { RedeemTokenClient, type RedemptionRow } from './RedeemTokenClient';

export const metadata = {
  title: 'Redeem Token | UniStudy',
  description: 'Redeem an AI-credit token from your administrator',
};

export const dynamic = 'force-dynamic';

export default async function RedeemTokenPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const [walletRes, attemptsRes] = await Promise.all([
    supabase.from('credit_wallets').select('balance').eq('user_id', user.id).maybeSingle(),
    supabase
      .from('token_redemption_attempts')
      .select('id, success, reason, credits, created_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(5),
  ]);

  return (
    <div className="max-w-2xl mx-auto py-4">
      <RedeemTokenClient
        initialBalance={walletRes.data?.balance ?? 0}
        recent={(attemptsRes.data as RedemptionRow[]) ?? []}
      />
    </div>
  );
}
