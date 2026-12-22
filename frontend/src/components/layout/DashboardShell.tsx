'use client';

import React, { useState, useEffect, useCallback, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'motion/react';
import { signout } from '@/app/(auth)/actions';
import { ThemeToggle } from '@/components/layout/ThemeToggle';
import { ModelSelector } from '@/components/layout/ModelSelector';
import SmartSearchBar from '@/components/layout/SmartSearchBar';
import { CommandPaletteModal, triggerCommandPalette } from '@/components/layout/CommandPaletteModal';
import { SignOutSubmitButton } from '@/components/layout/SignOutSubmitButton';
import { AnnouncementBanner } from '@/components/layout/AnnouncementBanner';
import { MobileSidebar } from '@/components/layout/MobileSidebar';
import { OfflineDownloadManager } from '@/components/layout/OfflineDownloadManager';
import { ReviewPrompt } from '@/components/feedback/ReviewPrompt';
import { OnboardingProvider } from '@/components/onboarding/OnboardingProvider';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '@/components/ui/tooltip';
import { UniStudyLogo } from '@/components/brand/UniStudyLogo';
import { SPRING_SNAPPY, useAppReducedMotion } from '@/lib/motion';
import { cn, formatAcademicLevel } from '@/lib/utils';
import {
  STUDENT_NAV_SECTIONS,
  ADMIN_PORTAL_ITEM,
  getStudentDockConfig,
  type NavItem,
  type NavSubItem,
} from '@/lib/navigation';
import {
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  ChevronRight,
  Coins,
  LayoutGrid,
} from 'lucide-react';

interface NavSection {
  title: string;
  items: NavItem[];
}

const NAV_SECTIONS: NavSection[] = STUDENT_NAV_SECTIONS as unknown as NavSection[];

interface DashboardProfile {
  id?: string | null;
  role?: string | null;
  avatar_url?: string | null;
  full_name?: string | null;
  username?: string | null;
  faculty?: string | null;
  degree_programme?: string | null;
  year_of_study?: string | number | null;
  subscription_tier?: string | null;
  institutions?: {
    name?: string | null;
    abbreviation?: string | null;
  } | null;
}

interface DashboardShellProps {
  profile: DashboardProfile | null;
  latestAnnouncement: { id: string; title: string; body: string } | null;
  initialWalletBalance?: number;
  children: React.ReactNode;
}

const subscribeStorage = (cb: () => void) => {
  window.addEventListener('storage', cb);
  window.addEventListener('unistudy-sidebar-change', cb);
  return () => {
    window.removeEventListener('storage', cb);
    window.removeEventListener('unistudy-sidebar-change', cb);
  };
};

const getSidebarCollapsedSnapshot = () => {
  try {
    return localStorage.getItem('unistudy_sidebar_collapsed') === 'true';
  } catch {
    return false;
  }
};

const subscribeHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};

const getHashSnapshot = () => (typeof window !== 'undefined' ? window.location.hash || '' : '');

export function DashboardShell({ profile, latestAnnouncement, initialWalletBalance, children }: DashboardShellProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const reducedMotion = useAppReducedMotion();
  const [walletBalance, setWalletBalance] = useState<number>(initialWalletBalance ?? 20);
  const [freePasses, setFreePasses] = useState<number | null>(null);
  const [paidCredits, setPaidCredits] = useState<number | null>(null);

  useEffect(() => {
    let isMounted = true;
    async function syncWallet() {
      try {
        const res = await fetch('/api/quota/status', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (isMounted) {
            if (typeof data.wallet_balance === 'number') setWalletBalance(data.wallet_balance);
            else if (typeof data.walletBalance === 'number') setWalletBalance(data.walletBalance);
            if (typeof data.free_passes === 'number') setFreePasses(data.free_passes);
            if (typeof data.paid_credits === 'number') setPaidCredits(data.paid_credits);
          }
        }
      } catch {
        // retain balance
      }
    }
    syncWallet();

    const handleCreditsChanged = (e: Event) => {
      const ce = e as CustomEvent<{ balance?: number; freePasses?: number; paidCredits?: number }>;
      if (typeof ce.detail?.balance === 'number') setWalletBalance(ce.detail.balance);
      if (typeof ce.detail?.freePasses === 'number') setFreePasses(ce.detail.freePasses);
      if (typeof ce.detail?.paidCredits === 'number') setPaidCredits(ce.detail.paidCredits);
    };
    window.addEventListener('unistudy-credits-changed', handleCreditsChanged);

    return () => {
      isMounted = false;
      window.removeEventListener('unistudy-credits-changed', handleCreditsChanged);
    };
  }, [pathname]);

  const isCollapsed = useSyncExternalStore(
    subscribeStorage,
    getSidebarCollapsedSnapshot,
    () => false
  );
  const currentHash = useSyncExternalStore(subscribeHash, getHashSnapshot, () => '');
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [clickedSub, setClickedSub] = useState<{ pathname: string; href: string } | null>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [mobileNavQuery, setMobileNavQuery] = useState('');
  const dockConfig = getStudentDockConfig();

  // Slide preview page auto-collapse & draw-out on mouse move
  const isSlidePreviewPage =
    /^\/dashboard\/courses\/[^/]+\/lectures\/[^/]+/.test(pathname) ||
    /^\/dashboard\/lectures\/[^/]+/.test(pathname);
  const [isHoverExpanded, setIsHoverExpanded] = useState(false);
  const effectiveCollapsed = isSlidePreviewPage ? !isHoverExpanded : isCollapsed;

  useEffect(() => {
    if (!isSlidePreviewPage) {
      setIsHoverExpanded(false);
      return;
    }

    const handleMouseMove = (e: MouseEvent) => {
      // If mouse is near the left edge (within 72px) or hovering the sidebar, draw out
      if (e.clientX <= 72) {
        setIsHoverExpanded(true);
      } else if (e.clientX > 270) {
        // Retract only when mouse has moved clearly back into the slide canvas
        setIsHoverExpanded(false);
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
    };
  }, [isSlidePreviewPage]);

  const setCollapsedStorage = useCallback((next: boolean) => {
    try {
      localStorage.setItem('unistudy_sidebar_collapsed', String(next));
      window.dispatchEvent(new Event('unistudy-sidebar-change'));
    } catch {}
  }, []);

  const toggleCollapse = useCallback(() => {
    if (isSlidePreviewPage) {
      setIsHoverExpanded((prev) => !prev);
      return;
    }
    setCollapsedStorage(!getSidebarCollapsedSnapshot());
  }, [isSlidePreviewPage, setCollapsedStorage]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isSlidePreviewPage && isHoverExpanded) {
        setIsHoverExpanded(false);
        return;
      }

      const target = e.target as HTMLElement;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (!isInput && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleCollapse();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleCollapse, isSlidePreviewPage, isHoverExpanded]);

  const isRouteActive = useCallback((href: string) => {
    const baseHref = href.split('#')[0].split('?')[0];
    if (baseHref === '/dashboard') {
      return pathname === '/dashboard';
    }
    return pathname === baseHref || pathname.startsWith(baseHref + '/');
  }, [pathname]);

  const isNavGroupActive = useCallback((item: NavItem) => {
    if (isRouteActive(item.href)) return true;
    return (item.subItems || []).some((sub) => isRouteActive(sub.href));
  }, [isRouteActive]);

  const activeClickedSubHref =
    clickedSub && clickedSub.pathname === pathname ? clickedSub.href : null;

  const isSubItemActive = (subHref: string) => {
    if (activeClickedSubHref) {
      return activeClickedSubHref === subHref;
    }
    const [pathAndQuery, hash] = subHref.split('#');
    const [basePath, queryStr] = pathAndQuery.split('?');
    if (pathname !== basePath) return false;
    if (queryStr) {
      const expected = new URLSearchParams(queryStr);
      for (const [k, v] of expected.entries()) {
        if (searchParams.get(k) !== v) return false;
      }
      return true;
    }
    if (hash) {
      return currentHash === `#${hash}`;
    }
    return !searchParams.toString() && !currentHash;
  };

  const toggleGroup = (item: NavItem) => {
    const currentlyOpen = openGroups[item.href] ?? isNavGroupActive(item);
    setOpenGroups((prev) => ({ ...prev, [item.href]: !currentlyOpen }));
  };

  const renderNav = (collapsed: boolean, navScopeId: string) => (
    <nav className="space-y-3.5 flex-1 overflow-y-auto overflow-x-hidden pr-0.5 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
      {profile?.role === 'admin' && (
        <div className={cn('pb-2 mb-2 border-b border-border/50', collapsed ? 'flex justify-center' : 'px-0.5')}>
          {collapsed ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Link
                    href={ADMIN_PORTAL_ITEM.href}
                    data-tour="nav-admin-portal"
                    className="flex items-center justify-center w-9 h-9 border border-[#D89A06]/50 bg-[#FEF8E7] dark:bg-white/5 text-[#00004E] dark:text-[#D89A06] hover:border-[#D89A06] rounded-xl transition-colors"
                    aria-label={ADMIN_PORTAL_ITEM.label}
                  >
                    <ADMIN_PORTAL_ITEM.icon className="w-4 h-4 text-[#D89A06]" />
                  </Link>
                }
              />
              <TooltipContent side="right" sideOffset={12}>
                <span className="font-semibold text-xs">{ADMIN_PORTAL_ITEM.label}</span>
              </TooltipContent>
            </Tooltip>
          ) : (
            <Link
              href={ADMIN_PORTAL_ITEM.href}
              data-tour="nav-admin-portal"
              className="flex items-center justify-between px-3 py-2 border border-[#D89A06]/40 bg-[#FEF8E7]/60 dark:bg-white/[0.04] hover:border-[#D89A06] text-[#00004E] dark:text-white rounded-xl transition-colors text-xs font-semibold group"
            >
              <div className="flex items-center gap-2">
                <ADMIN_PORTAL_ITEM.icon className="w-3.5 h-3.5 text-[#D89A06]" />
                <span>{ADMIN_PORTAL_ITEM.label}</span>
              </div>
              <ChevronRight className="w-3.5 h-3.5 text-muted-foreground group-hover:translate-x-0.5 transition-transform" />
            </Link>
          )}
        </div>
      )}

      {NAV_SECTIONS.map((section, sectionIdx) => (
        <div key={section.title} className={cn(sectionIdx > 0 && 'pt-1')}>
          {!collapsed ? (
            <div className="px-3 mb-1 select-none">
              <span className="text-[10px] font-semibold font-mono text-muted-foreground/70 uppercase tracking-wider">
                {section.title}
              </span>
            </div>
          ) : (
            sectionIdx > 0 && <div className="border-t border-border/40 my-2 mx-1" />
          )}

          <div className="space-y-0.5">
            {section.items.map((item: NavItem) => {
              const active = isNavGroupActive(item);
              const Icon = item.icon;
              const hasSubItems = Boolean(item.subItems && item.subItems.length > 0);
              const isOpen = openGroups[item.href] ?? active;

              if (collapsed) {
                return (
                  <div key={item.href} className="flex justify-center">
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Link
                            href={item.href}
                            data-tour={`nav-${item.id}`}
                            className={cn(
                              'relative flex items-center justify-center w-9 h-9 rounded-xl transition-colors',
                              active
                                ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E] font-bold shadow-2xs'
                                : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                            )}
                            aria-label={item.label}
                          >
                            <Icon className="w-4 h-4" />
                          </Link>
                        }
                      />
                      <TooltipContent side="right" sideOffset={12}>
                        <div className="font-medium text-xs">{item.label}</div>
                      </TooltipContent>
                    </Tooltip>
                  </div>
                );
              }

              return (
                <div key={item.href} className="space-y-0.5">
                  <div
                    className={cn(
                      'flex items-center rounded-xl transition-colors group relative',
                      active
                        ? 'text-white dark:text-[#00004E] font-semibold'
                        : 'text-[#3A4363] dark:text-[#A3A8C2] hover:bg-muted/60 hover:text-foreground font-medium'
                    )}
                  >
                    {active && (
                      <motion.div
                        layoutId={`${navScopeId}-active-pill`}
                        transition={reducedMotion ? { duration: 0 } : SPRING_SNAPPY}
                        className="absolute inset-0 rounded-xl bg-[#00004E] dark:bg-[#D89A06] shadow-2xs"
                      />
                    )}

                    <Link
                      href={item.href}
                      data-tour={`nav-${item.id}`}
                      onClick={() => {
                        setClickedSub(null);
                        if (hasSubItems) {
                          setOpenGroups((prev) => ({ ...prev, [item.href]: true }));
                        }
                      }}
                      className="relative z-10 flex-1 flex items-center min-w-0 px-3 py-2 text-xs"
                    >
                      <Icon
                        className={cn(
                          'w-4 h-4 mr-2.5 transition-colors shrink-0',
                          active
                            ? 'text-[#D89A06] dark:text-[#00004E]'
                            : 'text-muted-foreground group-hover:text-foreground'
                        )}
                      />
                      <span className="truncate">{item.label}</span>
                    </Link>

                    {hasSubItems && (
                      <button
                        type="button"
                        onClick={() => toggleGroup(item)}
                        aria-expanded={isOpen}
                        aria-label={`Toggle ${item.label} submenu`}
                        className={cn(
                          'relative z-10 p-1.5 mr-1 rounded-lg transition-colors focus:outline-hidden cursor-pointer',
                          active
                            ? 'text-white/80 hover:text-white dark:text-[#00004E]/80 dark:hover:text-[#00004E]'
                            : 'text-muted-foreground hover:text-foreground hover:bg-background/60'
                        )}
                      >
                        {isOpen ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>

                  <AnimatePresence initial={false}>
                    {hasSubItems && isOpen && (
                      <motion.div
                        initial={reducedMotion ? false : { opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                        transition={{ duration: reducedMotion ? 0 : 0.16, ease: 'easeOut' }}
                        className="overflow-hidden"
                      >
                        <div className="ml-4 pl-2.5 border-l border-border/70 space-y-0.5 py-1">
                          {item.subItems!.map((sub) => {
                            const SubIcon = sub.icon;
                            const subActive = isSubItemActive(sub.href);
                            return (
                              <Link
                                key={sub.href}
                                href={sub.href}
                                onClick={() =>
                                  setClickedSub({ pathname: sub.href.split('#')[0].split('?')[0], href: sub.href })
                                }
                                className={cn(
                                  'flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] transition-colors',
                                  subActive
                                    ? 'bg-[#F0F3F9] dark:bg-white/[0.06] text-[#00004E] dark:text-[#D89A06] font-semibold'
                                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                                )}
                              >
                                <SubIcon className={cn('w-3 h-3 shrink-0', subActive ? 'text-[#D89A06]' : 'opacity-70')} />
                                <span className="truncate">{sub.label}</span>
                              </Link>
                            );
                          })}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  const renderBottom = (collapsed: boolean) => (
    <div className="mt-auto border-t border-border/60 dark:border-white/10 pt-3 space-y-2">
      {collapsed ? (
        <div className="flex justify-center mb-1">
          <Tooltip>
            <TooltipTrigger
              render={
                <Link
                  href="/dashboard/settings/billing"
                  className="flex items-center justify-center w-9 h-9 rounded-xl hover:bg-muted/60 text-[#00004E] dark:text-[#D89A06] transition-all group"
                  aria-label="Passes & Billing"
                >
                  <Coins className="w-4 h-4 text-[#D89A06] group-hover:scale-105 transition-transform" />
                </Link>
              }
            />
            <TooltipContent side="right" sideOffset={12}>
              <div className="text-xs font-bold tabular-nums">
                {freePasses !== null ? `${freePasses}/8 Passes + ${paidCredits ?? 0} Credits` : `${walletBalance} Credits`}
              </div>
              <div className="text-[10px] text-muted-foreground">Free passes refill every 6h · Manage billing</div>
            </TooltipContent>
          </Tooltip>
        </div>
      ) : (
        <div className="px-2.5 py-1.5 flex items-center justify-between text-xs rounded-xl hover:bg-muted/40 transition-colors">
          <div className="flex items-center gap-2 min-w-0">
            <Coins className="w-3.5 h-3.5 text-[#D89A06] shrink-0" />
            <div className="flex items-center gap-1.5 truncate tabular-nums">
              <span className="font-semibold text-foreground">
                {freePasses !== null ? `${freePasses}/8 passes` : `${walletBalance} credits`}
              </span>
              {paidCredits !== null && paidCredits > 0 && (
                <span className="text-[10px] text-muted-foreground font-mono">+{paidCredits}</span>
              )}
            </div>
          </div>
          <Link
            href="/dashboard/settings/billing"
            className="text-[11px] font-semibold text-[#00004E] dark:text-[#D89A06] hover:underline shrink-0"
          >
            Billing
          </Link>
        </div>
      )}

      {collapsed ? (
        <div className="flex justify-center mb-1">
          <Tooltip>
            <TooltipTrigger
              render={
                <Link
                  href="/dashboard/settings/profile"
                  className="flex items-center justify-center group/avatar focus:outline-hidden rounded-full"
                  aria-label="Academic Profile"
                >
                  {profile?.avatar_url ? (
                    <img
                      src={profile.avatar_url}
                      alt="Profile avatar"
                      className="w-8 h-8 rounded-full object-cover ring-1 ring-border shadow-2xs"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-[#00004E] text-[#D89A06] dark:bg-[#D89A06] dark:text-[#00004E] font-bold text-xs flex items-center justify-center ring-1 ring-border shadow-2xs">
                      {profile?.full_name?.charAt(0) || profile?.username?.charAt(0) || 'U'}
                    </div>
                  )}
                </Link>
              }
            />
            <TooltipContent side="right" sideOffset={12}>
              <div className="text-xs font-bold">{profile?.full_name || profile?.username || 'UPSA Scholar'}</div>
              <div className="text-[10px] text-muted-foreground">
                {profile?.institutions?.abbreviation || 'UPSA'}
                {profile?.year_of_study ? ` · ${formatAcademicLevel(profile.year_of_study, profile?.degree_programme)}` : ''}
              </div>
            </TooltipContent>
          </Tooltip>
        </div>
      ) : (
        <Link
          href="/dashboard/settings/profile"
          className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-muted/50 transition-colors group"
        >
          {profile?.avatar_url ? (
            <img
              src={profile.avatar_url}
              alt="Profile avatar"
              className="w-8 h-8 rounded-full object-cover shrink-0 ring-1 ring-border"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-[#00004E] text-[#D89A06] dark:bg-[#D89A06] dark:text-[#00004E] shrink-0 flex items-center justify-center font-bold text-xs ring-1 ring-border">
              {profile?.full_name?.charAt(0) || profile?.username?.charAt(0) || 'U'}
            </div>
          )}
          <div className="text-xs min-w-0 flex-1">
            <div className="font-semibold text-foreground truncate group-hover:text-[#00004E] dark:group-hover:text-[#D89A06] transition-colors">
              {profile?.username || profile?.full_name?.split(' ')[0] || 'UPSA Scholar'}
            </div>
            <div className="text-muted-foreground text-[11px] truncate">
              {profile?.institutions?.abbreviation || 'UPSA'} · {formatAcademicLevel(profile?.year_of_study, profile?.degree_programme)}
            </div>
          </div>
          <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/40 group-hover:text-foreground group-hover:translate-x-0.5 transition-all" />
        </Link>
      )}

      {!collapsed && (
        <nav
          aria-label="Legal and policy links"
          className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 pb-1 text-[10px] text-muted-foreground"
        >
          <Link href="/privacy" className="hover:text-[#00004E] dark:hover:text-[#D89A06] hover:underline">
            Privacy
          </Link>
          <span aria-hidden="true">·</span>
          <Link href="/terms" className="hover:text-[#00004E] dark:hover:text-[#D89A06] hover:underline">
            Terms
          </Link>
          <span aria-hidden="true">·</span>
          <Link href="/cookies" className="hover:text-[#00004E] dark:hover:text-[#D89A06] hover:underline">
            Cookies
          </Link>
          <span aria-hidden="true">·</span>
          <Link href="/academic-integrity" className="hover:text-[#00004E] dark:hover:text-[#D89A06] hover:underline">
            Integrity
          </Link>
        </nav>
      )}

      <div className="px-0.5">
        <ModelSelector isCollapsed={collapsed} />
      </div>

      {collapsed ? (
        <div className="flex flex-col items-center gap-2 mb-1">
          <Tooltip>
            <TooltipTrigger
              render={
                <form action={signout}>
                  <SignOutSubmitButton collapsed />
                </form>
              }
            />
            <TooltipContent side="right" sideOffset={12}>
              Sign Out
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <div className="inline-flex">
                  <ThemeToggle />
                </div>
              }
            />
            <TooltipContent side="right" sideOffset={12}>
              Toggle Theme
            </TooltipContent>
          </Tooltip>
        </div>
      ) : (
        <div className="flex items-center gap-2 px-0.5">
          <div className="flex-1">
            <form action={signout}>
              <SignOutSubmitButton />
            </form>
          </div>
          <div className="flex-none">
            <ThemeToggle />
          </div>
        </div>
      )}
    </div>
  );

  const role = profile?.role === 'admin' ? 'admin' : 'student';
  const userName = profile?.full_name || profile?.username || null;
  return (
    <OnboardingProvider role={role} userName={userName}>
    <TooltipProvider delay={80}>
      <CommandPaletteModal isAdmin={profile?.role === 'admin'} />
      <ReviewPrompt />
      {/* Silent background offline downloader — renders nothing, fires once per 24 h */}
      {profile?.id && <OfflineDownloadManager userId={profile.id} />}

      <div className="min-h-[100dvh] bg-background flex flex-col md:flex-row">
        {/* Mobile: slim top bar + searchable More launcher (same nav config) */}
        <div className="md:hidden flex items-center justify-between px-4 h-14 border-b border-[#D89A06]/20 dark:border-white/10 bg-card/95 backdrop-blur-md sticky top-0 z-40 shadow-2xs">
          <Link href="/dashboard" className="flex items-center gap-2 min-w-0" aria-label="UniStudy dashboard home">
            <UniStudyLogo variant="icon" height={28} />
            <span className="text-sm font-semibold tracking-tight text-[#00004E] dark:text-white">UniStudy</span>
          </Link>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={triggerCommandPalette} aria-label="Search and quick jump" className="h-10 w-10 inline-flex items-center justify-center rounded-xl border border-border/70 bg-card text-muted-foreground hover:text-foreground cursor-pointer focus-visible:ring-2 focus-visible:ring-[#D89A06]">
              <Search className="w-4 h-4 text-[#D89A06]" />
            </button>
            <ThemeToggle />
          </div>
        </div>

        <MobileSidebar profile={profile} open={mobileMoreOpen} onOpenChange={(v)=>{ setMobileMoreOpen(v); if(!v) setMobileNavQuery(''); }} hideTrigger>
          <div className="mb-3 px-1 pt-1">
            <SmartSearchBar />
          </div>
          <div className="mb-3 px-1">
            <label className="sr-only" htmlFor="mobile-nav-filter">Filter navigation</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <input id="mobile-nav-filter" value={mobileNavQuery} onChange={(e)=>setMobileNavQuery(e.target.value)} placeholder="Filter pages..." className="w-full h-10 rounded-xl border border-border bg-background pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-2 focus:ring-[#D89A06]" />
            </div>
          </div>
          {mobileNavQuery.trim() ? (
            <nav className="space-y-1 flex-1 overflow-y-auto px-1" aria-label="Filtered navigation">
              {NAV_SECTIONS.flatMap(s=>s.items).flatMap(item => {
                const q = mobileNavQuery.toLowerCase();
                const matches = item.label.toLowerCase().includes(q) || (item.keywords||[]).some(k=>k.includes(q));
                const subMatches = (item.subItems||[]).filter(s=>s.label.toLowerCase().includes(q));
                const rows = [];
                if (matches) rows.push(item);
                for (const sub of subMatches) rows.push({ ...sub, id: item.id + sub.href, subItems: undefined });
                return rows as any[];
              }).map((item:any) => {
                const Icon=item.icon; const active=isRouteActive(item.href);
                return (
                  <Link key={item.href+item.label} href={item.href} onClick={()=>setMobileMoreOpen(false)} className={cn('flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm', active ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E] font-semibold' : 'text-foreground hover:bg-muted/60')}>
                    <Icon className={cn('w-4 h-4', active ? 'text-[#D89A06] dark:text-[#00004E]' : 'text-muted-foreground')} />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          ) : (
            <>
              {renderNav(false, 'mobile-student-nav')}
              {renderBottom(false)}
            </>
          )}
        </MobileSidebar>

        {/* Desktop Sidebar */}
        <aside
          onMouseEnter={() => {
            if (isSlidePreviewPage) setIsHoverExpanded(true);
          }}
          onMouseLeave={() => {
            if (isSlidePreviewPage) setIsHoverExpanded(false);
          }}
          className={cn(
            'hidden md:flex flex-col fixed inset-y-0 left-0 bg-[#FFFFFF] dark:bg-[#070720] border-r border-border/60 dark:border-white/10 transition-[width,padding,box-shadow,border-color] duration-200 ease-out select-none',
            isSlidePreviewPage && isHoverExpanded
              ? 'z-40 shadow-2xl border-border/80 dark:border-white/20 ring-1 ring-border/40'
              : 'z-30',
            effectiveCollapsed ? 'w-20 p-3' : 'w-64 p-4'
          )}
        >
          {effectiveCollapsed ? (
            <div className="flex flex-col items-center gap-2.5 mb-3 pt-1">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Link
                      href="/dashboard"
                      className="w-9 h-9 rounded-xl flex items-center justify-center hover:opacity-90 transition-opacity border border-border/70 bg-card focus:outline-hidden"
                      aria-label="UniStudy Home"
                    >
                      <UniStudyLogo variant="icon" height={24} />
                    </Link>
                  }
                />
                <TooltipContent side="right" sideOffset={12}>
                  UniStudy Workspace
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={toggleCollapse}
                      className="w-9 h-9 rounded-xl border border-border/70 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors focus:outline-hidden cursor-pointer"
                      aria-label="Expand sidebar (Ctrl+B)"
                    >
                      <PanelLeftOpen className="w-4 h-4" />
                    </button>
                  }
                />
                <TooltipContent side="right" sideOffset={12}>
                  Expand sidebar <span className="text-[10px] text-muted-foreground ml-1">(Ctrl+B)</span>
                </TooltipContent>
              </Tooltip>
            </div>
          ) : (
            <div className="flex items-center justify-between h-10 mb-3 px-1">
              <Link href="/dashboard" className="flex items-center gap-2 overflow-hidden">
                <UniStudyLogo height={30} />
              </Link>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={toggleCollapse}
                      className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors focus:outline-hidden cursor-pointer"
                      aria-label="Collapse sidebar (Ctrl+B)"
                    >
                      <PanelLeftClose className="w-4 h-4" />
                    </button>
                  }
                />
                <TooltipContent side="right" sideOffset={12}>
                  Collapse sidebar <span className="text-[10px] text-muted-foreground ml-1">(Ctrl+B)</span>
                </TooltipContent>
              </Tooltip>
            </div>
          )}

          {/* Search Trigger (Opens Cmd+K Spotlight in both states) */}
          <div className={cn('mb-3.5', effectiveCollapsed ? 'flex justify-center' : 'px-0.5')}>
            {effectiveCollapsed ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={triggerCommandPalette}
                      data-tour="global-search"
                      className="w-9 h-9 rounded-xl bg-muted/40 border border-border/70 flex items-center justify-center text-muted-foreground hover:text-foreground hover:border-[#D89A06]/50 transition-colors cursor-pointer"
                      aria-label="Quick Jump & Search (Ctrl+K)"
                    >
                      <Search className="w-4 h-4 text-[#D89A06]" />
                    </button>
                  }
                />
                <TooltipContent side="right" sideOffset={12}>
                  Quick Jump &amp; Search <span className="text-[10px] text-muted-foreground ml-1">(âŒ˜K)</span>
                </TooltipContent>
              </Tooltip>
            ) : (
              <div data-tour="global-search">
                <SmartSearchBar />
              </div>
            )}
          </div>

          {renderNav(effectiveCollapsed, 'desktop-student-nav')}
          {renderBottom(effectiveCollapsed)}
        </aside>

        {/* Main Content Area */}
        <main
          id="main-content"
          data-tour="dashboard-main"
          onClick={() => {
            if (isSlidePreviewPage && isHoverExpanded) {
              setIsHoverExpanded(false);
            }
          }}
          className={cn(
            'flex-1 overflow-y-auto relative min-h-[100dvh] transition-[margin,padding] duration-200 ease-out',
            isSlidePreviewPage
              ? 'p-2 pb-24 md:p-4 md:pb-4 md:ml-20'
              : (isCollapsed ? 'p-4 pb-24 md:p-8 md:pb-8 md:ml-20' : 'p-4 pb-24 md:p-8 md:pb-8 md:ml-64')
          )}
        >
          <AnnouncementBanner announcement={latestAnnouncement} />
          {children}
        </main>

        {/* Phone dock (<md): 5 slots with raised center Study Tutor action + More launcher.
            Tablet/desktop use sidebar/rail; this is mobile-only (no hamburger-primary). */}
        <nav aria-label="Primary mobile navigation" className="md:hidden fixed inset-x-0 bottom-0 z-50 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 pointer-events-none">
          <div className="pointer-events-auto mx-auto max-w-md rounded-2xl border border-border/80 bg-card/95 backdrop-blur-md shadow-lg shadow-black/5 dark:shadow-black/30">
            <div className="grid grid-cols-5 items-end px-2 py-1.5">
              {dockConfig.slots.slice(0,2).map((item) => {
                const Icon=item.icon; const active=isRouteActive(item.href);
                return (
                  <Link key={item.id} href={item.href} aria-label={item.label} aria-current={active ? 'page' : undefined} className={cn('min-h-[48px] flex flex-col items-center justify-center gap-1 rounded-xl px-1 text-[10px] font-medium transition-colors', active ? 'text-[#00004E] dark:text-[#D89A06]' : 'text-muted-foreground hover:text-foreground')}>
                    <Icon className={cn('w-5 h-5', active && 'text-[#D89A06]')} />
                    <span className="truncate max-w-full">{item.label.split(' ')[0]}</span>
                  </Link>
                );
              })}

              <Link href={dockConfig.primary.href} aria-label={dockConfig.primary.label} aria-current={isRouteActive(dockConfig.primary.href) ? 'page' : undefined} className="flex flex-col items-center justify-end -mt-5">
                <span className={cn('h-14 w-14 rounded-2xl flex items-center justify-center border shadow-sm transition-transform active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[#D89A06]', isRouteActive(dockConfig.primary.href) ? 'bg-[#D89A06] text-[#00004E] border-[#D89A06]' : 'bg-[#00004E] text-white border-[#D89A06]/50 dark:bg-[#D89A06] dark:text-[#00004E]')}>
                  <dockConfig.primary.icon className="w-6 h-6" />
                </span>
                <span className={cn('mt-1 text-[10px] font-semibold', isRouteActive(dockConfig.primary.href) ? 'text-[#00004E] dark:text-[#D89A06]' : 'text-muted-foreground')}>Tutor</span>
              </Link>

              {dockConfig.slots.slice(2,3).map((item) => {
                const Icon=item.icon; const active=isRouteActive(item.href);
                return (
                  <Link key={item.id} href={item.href} aria-label={item.label} aria-current={active ? 'page' : undefined} className={cn('min-h-[48px] flex flex-col items-center justify-center gap-1 rounded-xl px-1 text-[10px] font-medium transition-colors', active ? 'text-[#00004E] dark:text-[#D89A06]' : 'text-muted-foreground hover:text-foreground')}>
                    <Icon className={cn('w-5 h-5', active && 'text-[#D89A06]')} />
                    <span className="truncate max-w-full">Papers</span>
                  </Link>
                );
              })}

              <button type="button" onClick={()=>setMobileMoreOpen(true)} aria-label="Open all pages" aria-expanded={mobileMoreOpen} className={cn('min-h-[48px] flex flex-col items-center justify-center gap-1 rounded-xl px-1 text-[10px] font-medium transition-colors cursor-pointer', mobileMoreOpen ? 'text-[#00004E] dark:text-[#D89A06]' : 'text-muted-foreground hover:text-foreground')}>
                <LayoutGrid className="w-5 h-5" />
                <span>More</span>
              </button>
            </div>
          </div>
        </nav>
      </div>
    </TooltipProvider>
    </OnboardingProvider>
  );
}


