import { createClient } from '@/lib/supabase/server';
import { PastPapersSyncClient, type SyncStateRow } from './PastPapersSyncClient';

export const metadata = {
  title: 'Past Questions Sync | UniStudy Admin',
  description: 'Run and monitor the KLOK past-paper bank sync',
};

export const dynamic = 'force-dynamic';

export default async function AdminPastPapersSyncPage() {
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

  return (
    <div className="space-y-6 max-w-[1500px] mx-auto pb-12">
      <PastPapersSyncClient
        initialStates={(stateRes.data as SyncStateRow[]) ?? []}
        lock={lockRes.data ?? null}
        paperCount={paperCountRes.count ?? 0}
      />
    </div>
  );
}
