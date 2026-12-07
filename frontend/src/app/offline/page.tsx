'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { WifiOff, RefreshCw, LayoutDashboard, FileText, Calculator, BookOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { UniStudyLogo } from '@/components/brand/UniStudyLogo';

export default function OfflinePage() {
  const [isRetrying, setIsRetrying] = useState(false);
  const [isOnline, setIsOnline] = useState(false);

  useEffect(() => {
    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);

    const handleOnline = () => {
      setIsOnline(true);
      window.location.reload();
    };

    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleRetry = () => {
    setIsRetrying(true);
    if (typeof window !== 'undefined') {
      if (navigator.onLine) {
        window.location.reload();
      } else {
        setTimeout(() => setIsRetrying(false), 700);
      }
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF9F6] dark:bg-[#06061A] text-foreground flex flex-col items-center justify-center p-6 selection:bg-[#D89A06]/25">
      <div className="w-full max-w-md border border-border bg-card rounded-xl p-7 shadow-xs space-y-6">
        <div className="flex items-center justify-between border-b border-border/70 pb-4">
          <UniStudyLogo variant="primary" height={28} />
          <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-[#D89A06]" />
            {isOnline ? 'Connected' : 'Offline'}
          </span>
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#00004E] dark:text-[#D89A06]">
            <WifiOff className="w-3.5 h-3.5" />
            <span>No Network Connection</span>
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            This screen isn&apos;t cached locally yet
          </h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Your previously opened dashboard workspace, slide notes, math solutions, and past papers remain stored locally in your browser.
          </p>
        </div>

        <div className="space-y-2.5 pt-1">
          <Button
            onClick={handleRetry}
            disabled={isRetrying}
            className="w-full bg-[#00004E] hover:bg-[#00003E] dark:bg-[#D89A06] dark:hover:bg-[#c28a05] text-white dark:text-[#00004E] font-semibold h-10 rounded-lg gap-2 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${isRetrying ? 'animate-spin' : ''}`} />
            {isRetrying ? 'Checking connection...' : 'Retry Connection'}
          </Button>

          <div className="grid grid-cols-2 gap-2">
            <Link href="/dashboard" className="w-full">
              <Button variant="outline" className="w-full h-9 rounded-lg text-xs gap-1.5 justify-start cursor-pointer">
                <LayoutDashboard className="w-3.5 h-3.5 text-[#D89A06]" />
                Dashboard
              </Button>
            </Link>
            <Link href="/dashboard/courses" className="w-full">
              <Button variant="outline" className="w-full h-9 rounded-lg text-xs gap-1.5 justify-start cursor-pointer">
                <BookOpen className="w-3.5 h-3.5 text-[#D89A06]" />
                Courses &amp; Slides
              </Button>
            </Link>
            <Link href="/dashboard/past-papers" className="w-full">
              <Button variant="outline" className="w-full h-9 rounded-lg text-xs gap-1.5 justify-start cursor-pointer">
                <FileText className="w-3.5 h-3.5 text-[#D89A06]" />
                Past Papers
              </Button>
            </Link>
            <Link href="/dashboard/calculator" className="w-full">
              <Button variant="outline" className="w-full h-9 rounded-lg text-xs gap-1.5 justify-start cursor-pointer">
                <Calculator className="w-3.5 h-3.5 text-[#D89A06]" />
                Math &amp; Graph
              </Button>
            </Link>
          </div>
        </div>

        <div className="pt-3 border-t border-border/60 flex items-center justify-between text-[11px] text-muted-foreground font-mono">
          <span>UPSA Academic Workspace</span>
          <span>Local-first storage active</span>
        </div>
      </div>
    </div>
  );
}
