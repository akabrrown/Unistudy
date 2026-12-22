'use client';

import * as React from 'react';
import { CircleHelp } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export function HelpHint({ text, className, side = 'top' }: { text: string; className?: string; side?: 'top'|'right'|'bottom'|'left' }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label="Help"
            className={cn('inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:text-[#00004E] dark:hover:text-[#D89A06] hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D89A06] cursor-help', className)}
          >
            <CircleHelp className="h-3.5 w-3.5" />
          </button>
        }
      />
      <TooltipContent side={side} sideOffset={8} className="max-w-xs text-xs leading-relaxed">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}
