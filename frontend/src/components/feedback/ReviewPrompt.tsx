'use client';

import { useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { MessageSquareHeart, Star } from 'lucide-react';

const SEEN_KEY = 'unistudy_review_seen_v1';
const DISMISS_KEY = 'unistudy_review_dismissed_until_v1';
const SUBMITTED_KEY = 'unistudy_review_submitted_v1';
const VISITS_KEY = 'unistudy_review_visit_count_v1';
const FIRST_SEEN_KEY = 'unistudy_review_first_seen_v1';

function safeGet(key: string) {
  if (typeof window === 'undefined') return null;
  try {
    const v = localStorage.getItem(key);
    if (v !== null) return v;
  } catch {}
  // Cookie fallback: localStorage may be blocked or cleared between visits.
  const match = document.cookie.match(new RegExp(`(?:^|; )${key}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}
function safeSet(key: string, value: string) {
  if (typeof window === 'undefined') return;
  try { localStorage.setItem(key, value); } catch {}
  try {
    document.cookie = `${key}=${encodeURIComponent(value)}; Max-Age=31536000; Path=/; SameSite=Lax`;
  } catch {}
}

export function ReviewPrompt() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const eligibleRoute = useMemo(() => {
    if (!pathname) return false;
    if (!pathname.startsWith('/dashboard')) return false;
    // Don't interrupt core in-flow screens
    if (pathname.includes('/onboarding')) return false;
    if (pathname.includes('/lectures/')) return false;
    return true;
  }, [pathname]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!eligibleRoute) return;
    if (safeGet(SUBMITTED_KEY) === '1') return;

    let cancelled = false;
    const run = async () => {
      // If user already reviewed on another device/browser, don't ask again.
      try {
        const r = await fetch('/api/feedback/review', { method: 'GET', cache: 'no-store' });
        if (r.ok) {
          const j = await r.json().catch(() => null);
          if (j?.reviewed) {
            safeSet(SUBMITTED_KEY, '1');
            safeSet(SEEN_KEY, '1');
            return;
          }
        }
      } catch {
        // fail open to local behavior
      }

      if (cancelled) return;
      if (safeGet(SUBMITTED_KEY) === '1') return;

      const now = Date.now();
      const firstSeen = Number(safeGet(FIRST_SEEN_KEY) || '0');
      if (!firstSeen) safeSet(FIRST_SEEN_KEY, String(now));

      const visits = Number(safeGet(VISITS_KEY) || '0') + 1;
      safeSet(VISITS_KEY, String(visits));

      const dismissedUntil = Number(safeGet(DISMISS_KEY) || '0');
      if (dismissedUntil && now < dismissedUntil) return;
      if (safeGet(SEEN_KEY) === '1' && !dismissedUntil) return;

      const ageMs = now - (firstSeen || now);
      const usedEnough = visits >= 6 || ageMs >= 2 * 24 * 60 * 60 * 1000;
      if (!usedEnough) return;

      window.setTimeout(() => { if (!cancelled) setOpen(true); }, 1200);
    };

    void run();
    return () => { cancelled = true; };
  }, [eligibleRoute, pathname]);

  const closeForLater = (days = 7) => {
    safeSet(SEEN_KEY, '1');
    safeSet(DISMISS_KEY, String(Date.now() + days * 24 * 60 * 60 * 1000));
    setOpen(false);
  };

  const submit = async () => {
    if (rating < 1) {
      toast.error('Please select a rating before submitting.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/feedback/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rating,
          message: message.trim().slice(0, 1000),
          page: pathname,
        }),
      });
      // Even if endpoint is unavailable, don't trap the user; store locally and thank them.
      if (!res.ok) {
        try {
          const prev = JSON.parse(safeGet('unistudy_review_local_queue_v1') || '[]');
          prev.push({ rating, message: message.trim().slice(0, 1000), page: pathname, at: new Date().toISOString() });
          safeSet('unistudy_review_local_queue_v1', JSON.stringify(prev).slice(0, 5000));
        } catch {}
      }
      safeSet(SUBMITTED_KEY, '1');
      safeSet(SEEN_KEY, '1');
      setOpen(false);
      toast.success('Thank you for reviewing UniStudy.');
    } catch {
      try {
        const prev = JSON.parse(safeGet('unistudy_review_local_queue_v1') || '[]');
        prev.push({ rating, message: message.trim().slice(0, 1000), page: pathname, at: new Date().toISOString() });
        safeSet('unistudy_review_local_queue_v1', JSON.stringify(prev).slice(0, 5000));
      } catch {}
      safeSet(SUBMITTED_KEY, '1');
      setOpen(false);
      toast.success('Thanks! Your review was saved on this device.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!eligibleRoute) return null;

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) closeForLater(7); else setOpen(true); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="mx-auto mb-2 flex h-11 w-11 items-center justify-center rounded-xl bg-[#00004E] text-[#D89A06] dark:bg-[#D89A06]/15 dark:text-[#D89A06]">
            <MessageSquareHeart className="h-5 w-5" />
          </div>
          <DialogTitle className="text-center text-[#00004E] dark:text-white">How is UniStudy working for you?</DialogTitle>
          <DialogDescription className="text-center">
            You?ve used UniStudy for a bit. A quick review helps us improve the study experience for UPSA students.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          <div className="flex items-center justify-center gap-1.5" aria-label="Rating">
            {[1,2,3,4,5].map((n) => {
              const active = (hover || rating) >= n;
              return (
                <button
                  key={n}
                  type="button"
                  onMouseEnter={() => setHover(n)}
                  onMouseLeave={() => setHover(0)}
                  onClick={() => setRating(n)}
                  className="rounded-md p-1 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D89A06]"
                  aria-label={`Rate ${n} out of 5`}
                  aria-pressed={rating === n}
                >
                  <Star className={`h-7 w-7 ${active ? 'fill-[#D89A06] text-[#D89A06]' : 'text-muted-foreground/40'}`} />
                </button>
              );
            })}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="unistudy-review-message" className="text-xs font-semibold text-foreground">What should we improve? (optional)</label>
            <Textarea
              id="unistudy-review-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="e.g. Past papers loading, slide reading, quiz experience..."
              className="min-h-[96px] resize-y"
              maxLength={1000}
            />
            <div className="text-[11px] text-muted-foreground text-right tabular-nums">{message.length}/1000</div>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={() => closeForLater(7)} disabled={submitting}>Remind me later</Button>
          <Button type="button" onClick={submit} disabled={submitting} className="bg-[#00004E] text-white hover:bg-[#000038] dark:bg-[#D89A06] dark:text-[#00004E] dark:hover:bg-[#C28905]">
            {submitting ? 'Submitting...' : 'Submit review'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
