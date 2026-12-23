'use server';

import { createClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';

async function checkAdmin(supabase: any) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single();
  if (profile?.role !== 'admin') return null;
  return user;
}

async function logAudit(supabase: any, adminId: string, action: string, reviewId: string, details: Record<string, any>) {
  try {
    await supabase.from('admin_audit_logs').insert({
      admin_id: adminId,
      action_type: action,
      target_id: reviewId,
      target_type: 'product_reviews',
      details,
    });
  } catch {
    // audit logging is best-effort
  }
}

export async function setReviewApprovalAction(id: string, approved: boolean) {
  const supabase = await createClient();
  const admin = await checkAdmin(supabase);
  if (!admin) return { success: false, error: 'Unauthorized: Admin role required' };

  const { error } = await supabase.from('product_reviews').update({ is_approved: approved }).eq('id', id);
  if (error) return { success: false, error: error.message };

  await logAudit(supabase, admin.id, approved ? 'REVIEW_APPROVE' : 'REVIEW_UNAPPROVE', id, { approved });
  revalidatePath('/admin/reviews');
  return { success: true };
}

export async function setReviewFeaturedAction(id: string, featured: boolean) {
  const supabase = await createClient();
  const admin = await checkAdmin(supabase);
  if (!admin) return { success: false, error: 'Unauthorized: Admin role required' };

  // Featuring implies approval: an unapproved review must never reach the landing page.
  const patch = featured ? { is_featured: true, is_approved: true } : { is_featured: false };
  const { error } = await supabase.from('product_reviews').update(patch).eq('id', id);
  if (error) return { success: false, error: error.message };

  await logAudit(supabase, admin.id, featured ? 'REVIEW_FEATURE' : 'REVIEW_UNFEATURE', id, { featured });
  revalidatePath('/admin/reviews');
  return { success: true };
}

export async function deleteReviewAction(id: string) {
  const supabase = await createClient();
  const admin = await checkAdmin(supabase);
  if (!admin) return { success: false, error: 'Unauthorized: Admin role required' };

  const { error } = await supabase.from('product_reviews').delete().eq('id', id);
  if (error) return { success: false, error: error.message };

  await logAudit(supabase, admin.id, 'REVIEW_DELETE', id, {});
  revalidatePath('/admin/reviews');
  return { success: true };
}
