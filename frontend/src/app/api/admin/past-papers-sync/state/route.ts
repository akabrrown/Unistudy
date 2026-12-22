import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminApi } from '@/lib/security/adminGuard';

export const dynamic = 'force-dynamic';

// GET /api/admin/past-papers-sync/state – sync state, lock and bank size (admin only)
export async function GET() {
  const { error } = await requireAdminApi();
  if (error) return error;

  const supabase = await createClient();

  const [stateRes, lockRes, paperCountRes] = await Promise.all([
    supabase
      .from('past_paper_sync_state')
      .select('course_code, last_status, last_error, papers_found, papers_ingested, next_retry_at, last_attempt_at, last_success_at')
      .order('last_attempt_at', { ascending: false, nullsFirst: false })
      .limit(30),
    supabase
      .from('integration_sync_locks')
      .select('name, locked_until, locked_by')
      .eq('name', 'past_paper_bank_sync')
      .maybeSingle(),
    supabase.from('past_papers').select('*', { count: 'exact', head: true }),
  ]);

  return NextResponse.json({
    states: stateRes.data ?? [],
    lock: lockRes.data ?? null,
    paperCount: paperCountRes.count ?? 0,
  });
}
