import React from 'react';
import Link from 'next/link';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { UniStudyLogo } from '@/components/brand/UniStudyLogo';
import { ThemeToggle } from '@/components/layout/ThemeToggle';

interface AuthSplitLayoutProps {
  children: React.ReactNode;
  badge?: string;
  title: string;
  description: string;
  showcaseFeature?: string;
}

export function AuthSplitLayout({
  children,
  badge = 'UPSA Academic Portal',
  title,
  description,
}: AuthSplitLayoutProps) {
  return (
    <div className="min-h-screen w-full flex flex-col lg:flex-row bg-background">
      {/* Left Showcase Panel (Visible on lg+) */}
      <div className="hidden lg:flex lg:w-1/2 xl:w-[55%] relative bg-[#00004E] text-white overflow-hidden border-r border-[#D89A06]/25">
        <img
          src="/images/marketing/students-group.jpg"
          alt="University students studying together"
          className="absolute inset-0 h-full w-full object-cover transition-transform duration-[1.5s] ease-out hover:scale-[1.03] anim-image-reveal"
          loading="eager"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#00004E] via-[#00004E]/55 to-[#00004E]/20" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#00004E]/35 to-transparent" />

        <div className="relative z-10 flex flex-col justify-between w-full p-10 xl:p-14">
          {/* Top */}
          <div className="space-y-6">
            <Link
              href="/"
              className="inline-flex items-center gap-2 text-xs font-medium text-white/85 hover:text-[#D89A06] transition-colors py-1.5 px-3 rounded-lg bg-black/20 border border-white/15 hover:border-[#D89A06]/40 backdrop-blur-sm w-fit"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to unistudy.ai</span>
            </Link>
            <UniStudyLogo variant="primary" themeMode="dark" height={42} showSubtitle={false} />
          </div>

          {/* Bottom content over image */}
          <div className="max-w-xl space-y-5 anim-fade-up anim-delay-2">
            <div className="inline-flex items-center gap-2 text-[#D89A06] text-xs font-mono uppercase tracking-wider">
              <span className="w-1.5 h-1.5 rounded-full bg-[#D89A06]" />
              <span>{badge}</span>
            </div>
            <h1 className="text-4xl xl:text-5xl font-normal tracking-tight text-white leading-tight">
              {title}
            </h1>
            <p className="text-white/85 text-base leading-relaxed max-w-lg">
              {description}
            </p>
            <div className="flex items-center gap-6 pt-2 text-sm text-white/80">
              <span className="inline-flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#D89A06]" />
                Secure student account
              </span>
              <span className="font-mono text-white/60">&copy; {new Date().getFullYear()} UniStudy</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right Action Panel (Forms) */}
      <div className="flex-1 flex flex-col justify-between px-4 sm:px-8 md:px-12 lg:px-14 xl:px-20 py-6 lg:py-10 relative overflow-y-auto">
        <div className="hidden lg:flex items-center justify-end">
          <ThemeToggle />
        </div>

        {/* Mobile top navigation */}
        <div className="lg:hidden flex items-center justify-between pb-5 mb-4 border-b border-border/50">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Home</span>
          </Link>
          <UniStudyLogo variant="primary" height={30} showSubtitle={false} />
          <ThemeToggle />
        </div>

        {/* Mobile hero image (full feel) */}
        <div className="lg:hidden relative overflow-hidden rounded-2xl mb-6 min-h-[220px]">
          <img src="/images/marketing/students-group.jpg" alt="University students studying together" className="absolute inset-0 w-full h-full object-cover" loading="eager" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#00004E]/85 via-[#00004E]/35 to-transparent" />
          <div className="relative z-10 p-5 pt-24">
            <p className="text-xs font-mono text-[#D89A06] uppercase tracking-wider">{badge}</p>
            <h2 className="text-2xl font-semibold text-white mt-2 leading-tight">{title}</h2>
          </div>
        </div>

        <div className="w-full max-w-md mx-auto my-auto py-4">
          {children}
        </div>

        <div className="hidden lg:block h-4" aria-hidden="true" />
      </div>
    </div>
  );
}
