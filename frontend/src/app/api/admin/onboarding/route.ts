import { NextRequest, NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/security/adminGuard';
import { getAdminClient } from '@/lib/supabase/admin';

export async function GET() {
  const { error } = await requireAdminApi();
  if (error) return error;
  const supabase = getAdminClient() as any;
  const [articlesRes, checklistRes] = await Promise.all([
    supabase.from('help_articles').select('*').order('sort_order', { ascending: true }),
    supabase.from('onboarding_checklist_items').select('*').order('sort_order', { ascending: true }),
  ]);
  return NextResponse.json({
    articles: articlesRes.data || [],
    checklist: checklistRes.data || [],
    errors: { articles: articlesRes.error?.message || null, checklist: checklistRes.error?.message || null },
  });
}

export async function POST(req: NextRequest) {
  const { error } = await requireAdminApi();
  if (error) return error;
  const body = await req.json().catch(() => ({}));
  const supabase = getAdminClient() as any;
  if (body.type === 'article') {
    const payload = {
      slug: String(body.slug || '').trim(),
      category: String(body.category || 'General').trim(),
      title: String(body.title || '').trim(),
      body: String(body.body || '').trim(),
      role: body.role || 'student',
      sort_order: Number(body.sort_order || 0),
      published: body.published !== false,
    };
    const { data, error: dbErr } = await supabase.from('help_articles').upsert(payload, { onConflict: 'slug' }).select('*').single();
    if (dbErr) return NextResponse.json({ error: dbErr.message }, { status: 500 });
    return NextResponse.json({ article: data });
  }
  if (body.type === 'checklist') {
    const payload = {
      item_key: String(body.item_key || '').trim(),
      role: body.role || 'student',
      title: String(body.title || '').trim(),
      description: String(body.description || '').trim(),
      href: String(body.href || '/dashboard').trim(),
      sort_order: Number(body.sort_order || 0),
      enabled: body.enabled !== false,
    };
    const { data, error: dbErr } = await supabase.from('onboarding_checklist_items').upsert(payload, { onConflict: 'item_key' }).select('*').single();
    if (dbErr) return NextResponse.json({ error: dbErr.message }, { status: 500 });
    return NextResponse.json({ item: data });
  }
  return NextResponse.json({ error: 'Invalid type' }, { status: 400 });
}
