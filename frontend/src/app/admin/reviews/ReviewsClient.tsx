'use client';

import { useMemo, useState, useTransition } from 'react';
import { format } from 'date-fns';
import { Star, CheckCircle2, EyeOff, Award, Trash2, MessageSquare, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { AdminMetricCard } from '@/components/admin/AdminMetricCard';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ConfirmActionDialog } from '@/components/ui/confirm-action-dialog';
import { cn } from '@/lib/utils';
import {
  setReviewApprovalAction,
  setReviewFeaturedAction,
  deleteReviewAction,
} from './actions';

export interface ReviewItem {
  id: string;
  rating: number;
  message: string | null;
  page: string | null;
  source: string;
  reviewer: string;
  is_approved: boolean;
  is_featured: boolean;
  created_at: string;
}

type Filter = 'all' | 'pending' | 'approved' | 'featured';

function Stars({ rating, className }: { rating: number; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)} aria-label={`${rating} of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={cn(
            'w-3.5 h-3.5',
            n <= rating ? 'fill-[#D89A06] text-[#D89A06]' : 'text-muted-foreground/30'
          )}
        />
      ))}
    </span>
  );
}

export function ReviewsClient({ initialReviews }: { initialReviews: ReviewItem[] }) {
  const [reviews, setReviews] = useState<ReviewItem[]>(initialReviews);
  const [filter, setFilter] = useState<Filter>('all');
  // useState<ReviewItem | null>(null) is the pending-delete target
  const [deleteTarget, setDeleteTarget] = useState<ReviewItem | null>(null);
  const [pending, startTransition] = useTransition();

  const counts = useMemo(() => {
    const total = reviews.length;
    const approved = reviews.filter((r) => r.is_approved).length;
    const featured = reviews.filter((r) => r.is_featured).length;
    const pendingCount = total - approved;
    const avg = total > 0 ? reviews.reduce((s, r) => s + r.rating, 0) / total : 0;
    return { total, approved, featured, pendingCount, avg };
  }, [reviews]);

  const visible = useMemo(() => {
    if (filter === 'pending') return reviews.filter((r) => !r.is_approved);
    if (filter === 'approved') return reviews.filter((r) => r.is_approved);
    if (filter === 'featured') return reviews.filter((r) => r.is_featured);
    return reviews;
  }, [reviews, filter]);

  const applyApproval = (review: ReviewItem, approved: boolean) => {
    startTransition(async () => {
      const res = await setReviewApprovalAction(review.id, approved);
      if (!res.success) {
        toast.error(res.error || 'Failed to update review');
        return;
      }
      setReviews((prev) =>
        prev.map((r) => (r.id === review.id ? { ...r, is_approved: approved, is_featured: approved ? r.is_featured : false } : r))
      );
      toast.success(approved ? 'Review approved' : 'Review hidden from public');
    });
  };

  const applyFeatured = (review: ReviewItem, featured: boolean) => {
    startTransition(async () => {
      const res = await setReviewFeaturedAction(review.id, featured);
      if (!res.success) {
        toast.error(res.error || 'Failed to update review');
        return;
      }
      setReviews((prev) =>
        prev.map((r) => (r.id === review.id ? { ...r, is_featured: featured, is_approved: featured ? true : r.is_approved } : r))
      );
      toast.success(featured ? 'Review featured on the landing page' : 'Review unfeatured');
    });
  };

  const applyDelete = () => {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    startTransition(async () => {
      const res = await deleteReviewAction(id);
      if (!res.success) {
        toast.error(res.error || 'Failed to delete review');
        return;
      }
      setReviews((prev) => prev.filter((r) => r.id !== id));
      setDeleteTarget(null);
      toast.success('Review deleted');
    });
  };

  return (
    <>
      <AdminPageHeader
        title="Student Reviews"
        subtitle="Moderate in-app feedback. Approved reviews appear on the landing page; featured ones rank first."
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminMetricCard label="Total Reviews" value={String(counts.total)} subtext="from the in-app prompt" icon={MessageSquare} />
        <AdminMetricCard label="Average Rating" value={counts.avg ? counts.avg.toFixed(1) : 'â€“'} subtext="out of 5" icon={Star} />
        <AdminMetricCard label="Awaiting Moderation" value={String(counts.pendingCount)} subtext="hidden from public" icon={EyeOff} />
        <AdminMetricCard label="Featured" value={String(counts.featured)} subtext="top of landing page" icon={Award} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['all', `All (${counts.total})`],
            ['pending', `Pending (${counts.pendingCount})`],
            ['approved', `Approved (${counts.approved})`],
            ['featured', `Featured (${counts.featured})`],
          ] as [Filter, string][]
        ).map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={filter === key ? 'default' : 'outline'}
            onClick={() => setFilter(key)}
            className="text-xs h-8 cursor-pointer"
          >
            {label}
          </Button>
        ))}
        {pending && (
          <span className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
            <RefreshCw className="w-3 h-3 animate-spin" /> savingâ€¦
          </span>
        )}
      </div>

      {visible.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-sm text-muted-foreground">
            No reviews in this view yet.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {visible.map((review) => (
            <Card key={review.id} className="shadow-sm border-border">
              <CardContent className="p-4 flex flex-col sm:flex-row sm:items-start gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Stars rating={review.rating} />
                    <span className="text-xs font-semibold text-foreground">{review.reviewer}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {format(new Date(review.created_at), 'MMM d, yyyy HH:mm')}
                    </span>
                    <Badge
                      variant="outline"
                      className={cn(
                        'text-[10px] font-mono uppercase',
                        review.is_approved
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                          : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30'
                      )}
                    >
                      {review.is_approved ? 'public' : 'hidden'}
                    </Badge>
                    {review.is_featured && (
                      <Badge variant="outline" className="text-[10px] font-mono uppercase bg-primary/10 text-primary border-primary/30">
                        featured
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm text-foreground whitespace-pre-wrap break-words">
                    {review.message?.trim() || '(no message â€“ rating only)'}
                  </p>
                  {review.page && (
                    <p className="text-[11px] text-muted-foreground font-mono truncate">from {review.page}</p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-start">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs gap-1 cursor-pointer"
                    disabled={pending}
                    onClick={() => applyApproval(review, !review.is_approved)}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {review.is_approved ? 'Hide' : 'Approve'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs gap-1 cursor-pointer"
                    disabled={pending}
                    onClick={() => applyFeatured(review, !review.is_featured)}
                  >
                    <Award className="w-3.5 h-3.5" />
                    {review.is_featured ? 'Unfeature' : 'Feature'}
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-rose-500 hover:text-rose-600 cursor-pointer"
                    disabled={pending}
                    onClick={() => setDeleteTarget(review)}
                    aria-label="Delete review"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <ConfirmActionDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete this review?"
        description="It will be removed permanently and disappear from the landing page."
        confirmLabel="Delete Review"
        loading={pending}
        onConfirm={applyDelete}
      />
    </>
  );
}
