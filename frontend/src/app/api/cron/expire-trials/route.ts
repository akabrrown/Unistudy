import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isAuthorizedCron } from '@/lib/security/cronAuth';

// Called by Vercel Cron or a similar scheduler.
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    console.error('[cron/expire-trials] Supabase service credentials are not configured');
    return NextResponse.json({ error: 'Server not configured' }, { status: 503 });
  }

  // Service role: cron has no user session, and `plan` is a protected column.
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const now = new Date().toISOString();

  try {
    const { data: expiredTrials, error } = await supabase
      .from('profiles')
      .select('id')
      .eq('plan', 'pro')
      .lt('trial_ends_at', now);

    if (error) throw error;

    let downgradedCount = 0;

    if (expiredTrials && expiredTrials.length > 0) {
      for (const u of expiredTrials) {
        await supabase.from('profiles').update({ plan: 'free' }).eq('id', u.id);
        downgradedCount++;
      }
    }

    return NextResponse.json({ success: true, downgradedCount });
  } catch (err: any) {
    console.error('Cron Error:', err);
    return NextResponse.json({ error: 'Failed to process cron job' }, { status: 500 });
  }
}
