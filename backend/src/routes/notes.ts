import { Router, Request, Response } from 'express';
import { authenticateUser } from '../middleware/auth';
import { supabaseAsUser } from '../lib/supabase';

const router = Router();
router.use(authenticateUser);

router.get('/:lectureId', async (req: Request, res: Response) => {
  const supabase = supabaseAsUser(req.user!.jwt);
  const lectureId = String(req.params.lectureId);

  // slide_notes is keyed by slide_id (not lecture_id); resolve via lecture slides.
  const { data: slides, error: slidesError } = await supabase
    .from('slides')
    .select('id')
    .eq('lecture_id', lectureId)
    .order('slide_number', { ascending: true })
    .limit(500);
  if (slidesError) return res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? slidesError.message : undefined });

  const slideIds = (slides || []).map((s: any) => s.id).filter(Boolean);
  if (slideIds.length === 0) {
    res.setHeader('Cache-Control', 'private, max-age=30, stale-while-revalidate=60');
    return res.json([]);
  }

  const { data, error } = await supabase
    .from('slide_notes')
    .select('id, slide_id, user_id, content, created_at, updated_at')
    .in('slide_id', slideIds)
    .order('created_at', { ascending: true })
    .limit(1000);

  if (error) return res.status(500).json({ error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  res.setHeader('Cache-Control', 'private, max-age=30, stale-while-revalidate=60');
  res.json(data || []);
});

export default router;
