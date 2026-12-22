import { createClient } from '@/lib/supabase/server';
import { TokensClient, type AdminTokenRow } from './TokensClient';

export const metadata = {
  title: 'Token Management | UniStudy Admin',
  description: 'Generate redeem tokens for students and manage existing ones',
};

export const dynamic = 'force-dynamic';

export default async function AdminTokensPage() {
  const supabase = await createClient();
  const { data } = await supabase
    .from('admin_tokens')
    .select('id, token, credits, max_uses, current_uses, expires_at, revoked_at, created_at')
    .order('created_at', { ascending: false })
    .limit(100);

  return (
    <div className="space-y-6 max-w-[1500px] mx-auto pb-12">
      <TokensClient initialTokens={(data as AdminTokenRow[]) ?? []} />
    </div>
  );
}
