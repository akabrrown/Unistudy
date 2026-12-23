import { createClient } from '@/lib/supabase/server';
import { ReviewsClient, type ReviewItem } from './ReviewsClient';

export const metadata = {
  title: 'Student Reviews | UniStudy Admin',
  description: 'Moderate in-app reviews, approve them for the landing page and feature the best ones',
};

export const dynamic = 'force-dynamic';

export default async function AdminReviewsPage() {
  const supabase = await createClient();

  const { data: reviews } = await supabase
    .from('product_reviews')
    .select('id, user_id, rating, message, page, source, display_name, is_approved, is_featured, created_at')
    .order('created_at', { ascending: false })
    .limit(200);

  // product_reviews.user_id references auth.users, so resolve names from profiles.
  const userIds = Array.from(new Set((reviews || []).map((r: any) => r.user_id).filter(Boolean)));
  const nameMap = new Map<string, string>();
  if (userIds.length > 0) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, full_name, username')
      .in('id', userIds as string[]);
    for (const p of profiles || []) {
      nameMap.set(p.id, p.full_name || p.username || 'Student');
    }
  }

  const items: ReviewItem[] = (reviews || []).map((r: any) => ({
    id: r.id,
    rating: r.rating,
    message: r.message,
    page: r.page,
    source: r.source,
    reviewer:
      r.display_name || (r.user_id ? nameMap.get(r.user_id) : null) || 'Anonymous student',
    is_approved: Boolean(r.is_approved),
    is_featured: Boolean(r.is_featured),
    created_at: r.created_at,
  }));

  return (
    <div className="space-y-6 max-w-[1500px] mx-auto pb-12">
      <ReviewsClient initialReviews={items} />
    </div>
  );
}
