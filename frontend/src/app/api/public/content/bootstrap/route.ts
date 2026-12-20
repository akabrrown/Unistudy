import { NextResponse } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';

export const revalidate = 60; // Cache on edge for 60 seconds

export async function GET() {
  try {
    const supabase = getAdminClient() as any;

    // Parallel fetch of public CMS assets & real user reviews
    const [
      faqsRes,
      reviewsRes,
      quotesRes,
      announcementsRes,
    ] = await Promise.all([
      supabase.from('public_faqs').select('*').eq('is_published', true).order('display_order', { ascending: true }),
      // Real user-submitted reviews (no mock/fake testimonials).
      supabase
        .from('product_reviews')
        .select('id, rating, message, created_at, user_id, page, source, is_approved, is_featured, display_name, program')
        .eq('is_approved', true)
        .not('message', 'is', null)
        .order('is_featured', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(12),
      supabase.from('platform_quotes').select('*').eq('is_active', true).limit(10),
      supabase.from('announcements').select('*').eq('type', 'banner').order('created_at', { ascending: false }).limit(1),
    ]);

    // Resolve reviewer display names safely (first name / username fallback) from profiles.
    let testimonials: any[] = [];
    const reviews = (reviewsRes.data || []).filter((r: any) => typeof r?.message === 'string' && r.message.trim().length > 0);
    if (reviews.length > 0) {
      const userIds = Array.from(new Set(reviews.map((r: any) => r.user_id).filter(Boolean)));
      let profileMap = new Map<string, any>();
      if (userIds.length > 0) {
        const { data: profiles } = await supabase
          .from('profiles')
          .select('id, full_name, username, degree_programme, year_of_study')
          .in('id', userIds);
        for (const p of profiles || []) profileMap.set(p.id, p);
      }

      testimonials = reviews.map((r: any) => {
        const profile = r.user_id ? profileMap.get(r.user_id) : null;
        const name = (r.display_name || profile?.full_name || profile?.username || 'UniStudy Student').toString().trim();
        const role = profile?.year_of_study ? `Level ${profile.year_of_study} Student` : 'UniStudy Student';
        return {
          id: r.id,
          student_name: name,
          student_role: role,
          program: r.program || profile?.degree_programme || null,
          content: r.message,
          rating: Math.max(1, Math.min(5, Number(r.rating) || 5)),
          created_at: r.created_at,
        };
      });
    }

    return NextResponse.json({
      // No fake/mock aggregate stats.
      stats: null,
      faqs: faqsRes.data && faqsRes.data.length > 0 ? faqsRes.data : null,
      testimonials,
      quotes: quotesRes.data || [],
      activeAnnouncement: announcementsRes.data && announcementsRes.data.length > 0 ? announcementsRes.data[0] : null,
    });
  } catch {
    return NextResponse.json(
      {
        stats: null,
        faqs: null,
        testimonials: [],
        quotes: [],
        activeAnnouncement: null,
      },
      { status: 200 }
    );
  }
}
