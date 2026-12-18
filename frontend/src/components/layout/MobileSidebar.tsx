"use client";

import React, { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { Sheet, SheetContent, SheetTrigger, SheetTitle, SheetClose } from "@/components/ui/sheet";
import { Menu, X, GraduationCap } from "lucide-react";
import { UniStudyLogo } from "@/components/brand/UniStudyLogo";
import { formatAcademicLevel } from "@/lib/utils";

export function MobileSidebar({
  children,
  profile,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: {
  children: React.ReactNode;
  profile?: any;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = onOpenChange ?? setUncontrolledOpen;
  const pathname = usePathname();

  // Close the sheet when the pathname changes (e.g., when a user clicks a link)
  const setOpenRef = React.useRef(setOpen);
  setOpenRef.current = setOpen;
  useEffect(() => {
    setOpenRef.current(false);
  }, [pathname]);

  const sheet = (
    <Sheet open={open} onOpenChange={setOpen}>
      {!hideTrigger && (
        <SheetTrigger className="p-2 rounded-xl text-foreground hover:bg-muted border border-border/70 focus:outline-hidden focus:ring-2 focus:ring-[#D89A06] transition-colors cursor-pointer shadow-2xs">
          <Menu className="w-5 h-5 text-[#00004E] dark:text-white" />
          <span className="sr-only">Open navigation menu</span>
        </SheetTrigger>
      )}
      <SheetContent side="bottom" className="p-0 flex flex-col w-full max-h-[88dvh] rounded-t-3xl bg-[#FFFFFF] dark:bg-[#070720] border-t border-[#D89A06]/30 dark:border-white/10 shadow-2xl overflow-hidden">
        <SheetTitle className="sr-only">Student navigation launcher</SheetTitle>
        <div className="flex justify-center pt-2 pb-1">
          <span className="h-1 w-10 rounded-full bg-muted-foreground/25" aria-hidden="true" />
        </div>
        <div className="px-4 pb-3 border-b border-[#D89A06]/20 dark:border-white/10 flex items-center justify-between bg-[#F8F9FD] dark:bg-[#05051C]">
          <div className="flex items-center gap-3 min-w-0">
            <UniStudyLogo height={28} />
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] font-semibold uppercase font-mono text-[#D89A06] tracking-wider leading-none">All pages</span>
              <span className="text-xs text-muted-foreground font-medium truncate">{profile?.institutions?.abbreviation || 'UPSA'} · {formatAcademicLevel(profile?.year_of_study, profile?.degree_programme)}</span>
            </div>
          </div>
          <SheetClose className="h-9 w-9 inline-flex items-center justify-center rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors cursor-pointer" aria-label="Close menu">
            <X className="w-4 h-4" />
          </SheetClose>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-3 pb-[max(1rem,env(safe-area-inset-bottom))] [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">{children}</div>
      </SheetContent>
    </Sheet>
  );

  if (hideTrigger) return sheet;
  return (
    <div className="md:hidden flex items-center justify-between px-4 py-3 border-b border-[#D89A06]/20 dark:border-white/10 bg-card/95 backdrop-blur-md sticky top-0 z-40 shadow-2xs">
      <div className="flex items-center gap-2.5">
        <UniStudyLogo height={30} />
        <span className="hidden xs:inline-flex items-center gap-1 text-[10px] font-semibold uppercase font-mono px-2 py-0.5 rounded-full bg-[#FEF8E7] dark:bg-[#00004E] text-[#00004E] dark:text-[#D89A06] border border-[#D89A06]/30">
          <GraduationCap className="w-3 h-3 text-[#D89A06]" />UPSA
        </span>
      </div>
      {sheet}
    </div>
  );
}

