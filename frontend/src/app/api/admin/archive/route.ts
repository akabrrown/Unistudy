import { NextRequest, NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/security/adminGuard';
import {
  refreshArchiveIndex,
  searchArchivePapers,
  getArchiveIndexStatus,
  isArchiveSourceEnabled,
} from '@/lib/past-papers/upsaArchive';
import { getPaperSource } from '@/lib/past-papers/ingestion';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// GET /api/admin/archive            -> index status
// GET /api/admin/archive?q=BITM304   -> search the index
export async function GET(req: NextRequest) {
  const { error } = await requireAdminApi();
  if (error) return error;

  const q = (req.nextUrl.searchParams.get('q') || '').trim();

  if (q) {
    const items = await searchArchivePapers(q);
    return NextResponse.json({ query: q, count: items.length, items });
  }

  const status = await getArchiveIndexStatus();
  return NextResponse.json({
    ...status,
    sourceEnabled: isArchiveSourceEnabled(),
    paperSource: getPaperSource(),
  });
}

// POST /api/admin/archive -> refresh the index from the UPSA-Virtual folder
export async function POST() {
  const { error } = await requireAdminApi();
  if (error) return error;

  const result = await refreshArchiveIndex();
  const status = await getArchiveIndexStatus();

  return NextResponse.json(
    { ...result, index: status },
    { status: result.success ? 200 : 502 }
  );
}
