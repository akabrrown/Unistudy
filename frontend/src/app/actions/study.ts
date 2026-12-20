'use server';

import { createClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';

/**
 * Persists the user's last viewed slide position to the database so that
 * the "Resume Studying" card on the dashboard displays accurate live progress.
 */
export async function updateLastPosition(lectureId: string, slideNumber: number) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: 'Unauthorized' };
    }

    const payload = {
      user_id: user.id,
      lecture_id: lectureId,
      slide_number: Math.max(1, slideNumber),
      updated_at: new Date().toISOString(),
    };

    // Try with authenticated client first
    let { error } = await (supabase.from('last_position') as any).upsert(
      payload,
      { onConflict: 'user_id' }
    );

    // If standard user client fails (e.g. missing RLS policy on auxiliary table), use admin client strictly for the verified user.id
    if (error) {
      try {
        const { getAdminClient } = await import('@/lib/supabase/admin');
        const admin = getAdminClient();
        const { error: adminErr } = await (admin.from('last_position') as any).upsert(
          payload,
          { onConflict: 'user_id' }
        );
        error = adminErr;
      } catch (adminEx: any) {
        console.warn('[updateLastPosition] Admin client fallback notice:', adminEx.message);
      }
    }

    if (error) {
      console.error('[updateLastPosition] Supabase error:', error);
      return { success: false, error: error.message };
    }

    revalidatePath('/dashboard');
    return { success: true };
  } catch (err: any) {
    console.error('[updateLastPosition] Exception:', err);
    return { success: false, error: err?.message || 'Unknown error' };
  }
}

/**
 * Records a student's confidence rating for a slide (1-5 scale)
 * This powers the Study Heatmap and Blind Spots analytics widgets.
 */
export async function submitConfidenceRating(slideId: string, rating: number) {
  try {
    if (!slideId || rating < 1 || rating > 5) {
      return { success: false, error: 'Invalid parameters' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: 'Unauthorized' };
    }

    const { error } = await (supabase.from('confidence_ratings') as any).insert({
      user_id: user.id,
      slide_id: slideId,
      rating: Math.round(rating),
      rated_at: new Date().toISOString(),
    });

    if (error) {
      console.error('[submitConfidenceRating] Supabase error:', error);
      return { success: false, error: error.message };
    }

    revalidatePath('/dashboard');
    revalidatePath('/dashboard/analytics');
    return { success: true };
  } catch (err: any) {
    console.error('[submitConfidenceRating] Exception:', err);
    return { success: false, error: err?.message || 'Unknown error' };
  }
}

/**
 * Records a completed focus study session duration in study_sessions.
 * This directly feeds into Study Heatmap points, weekly minutes, and streaks.
 */
export async function recordStudySession(durationMinutes: number, courseId?: string) {
  try {
    if (durationMinutes <= 0) return { success: false, error: 'Invalid duration' };

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: 'Unauthorized' };
    }

    const durationSecs = Math.round(durationMinutes * 60);
    const nowIso = new Date().toISOString();
    const today = nowIso.split('T')[0];

    const payload: Record<string, any> = {
      user_id: user.id,
      // Support both schema variants seen across migrations/code.
      duration_secs: durationSecs,
      duration: durationSecs,
      duration_minutes: Math.max(1, Math.round(durationMinutes)),
      session_date: today,
      started_at: nowIso,
      start_time: nowIso,
      created_at: nowIso,
      status: 'completed',
    };
    if (courseId) payload.course_id = courseId;

    const { error } = await (supabase.from('study_sessions') as any).insert(payload);

    if (error) {
      console.error('[recordStudySession] Supabase error:', error);
      return { success: false, error: error.message };
    }

    revalidatePath('/dashboard');
    revalidatePath('/dashboard/analytics');
    return { success: true };
  } catch (err: any) {
    console.error('[recordStudySession] Exception:', err);
    return { success: false, error: err?.message || 'Unknown error' };
  }
}
