'use client';

import React, { useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { cn } from '@/lib/utils';
import {
  parseSlideExplanationSections,
  type ExplanationCardKind,
} from '../../../../shared/lib/slideExplanationCards';

interface ScannableExplanationCardsProps {
  markdown: string;
  slideNumber: number;
  className?: string;
}

const KIND_META: Record<
  ExplanationCardKind,
  { tag: string; borderClass: string; tagClass: string }
> = {
  key_idea: {
    tag: 'KEY IDEA',
    borderClass: 'border-l-[#00004E] dark:border-l-[#D89A06]',
    tagClass: 'text-[#00004E] dark:text-[#D89A06]',
  },
  breakdown: {
    tag: 'BREAKDOWN',
    borderClass: 'border-l-border',
    tagClass: 'text-muted-foreground',
  },
  example: {
    tag: 'EXAMPLE',
    borderClass: 'border-l-emerald-600/70',
    tagClass: 'text-emerald-700 dark:text-emerald-400',
  },
  exam_tip: {
    tag: 'EXAM TIP',
    borderClass: 'border-l-[#D89A06]',
    tagClass: 'text-[#8a6104] dark:text-[#D89A06]',
  },
};

export function ScannableExplanationCards({
  markdown,
  slideNumber,
  className,
}: ScannableExplanationCardsProps) {
  const parsed = useMemo(
    () => parseSlideExplanationSections(markdown, slideNumber),
    [markdown, slideNumber]
  );

  if (parsed.cards.length === 0) return null;

  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex items-center justify-between text-[11px] font-mono text-muted-foreground border-b border-border/60 pb-2">
        <span>STRUCTURED EXPLANATION</span>
        <span>SOURCE: SLIDE {parsed.slideNumber}</span>
      </div>

      <div className="space-y-3">
        {parsed.cards.map((card) => {
          const meta = KIND_META[card.kind];
          return (
            <article
              key={card.id}
              className={cn(
                'rounded-lg border border-border/70 border-l-[3px] bg-background/60 px-3.5 py-3 space-y-1.5',
                meta.borderClass
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={cn('text-[10px] font-mono font-bold tracking-wider', meta.tagClass)}>
                  {meta.tag}
                </span>
                <span className="text-[10px] font-mono text-muted-foreground truncate">
                  {card.title}
                </span>
              </div>
              <div className="prose prose-sm dark:prose-invert max-w-none text-foreground/95 leading-relaxed [&>p]:my-1 [&>ul]:my-1 [&>ol]:my-1">
                <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
                  {card.body}
                </ReactMarkdown>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
