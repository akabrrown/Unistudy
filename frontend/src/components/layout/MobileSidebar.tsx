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
      <SheetContent side="bottom" className="p-0 flex flex-col w-full max-h-[88dvh] rounded-t-2xl bg-[#FFFFFF] dark:bg-[#070720] border-t border-[#D89A06]/30 dark:border-white/10 shadow-2xl">
        <SheetTitle className="sr-only">Student navigation launcher</SheetTitle>
        <div className="p-4 border-b border-[#D89A06]/20 dark:border-white/10 flex items-center justify-between bg-[#F8F9FD] dark:bg-[#05051C]">
          <div className="flex items-center gap-2">
            <UniStudyLogo height={28} />
            <div className="flex flex-col">
              <span className="text-[10px] font-semibold uppercase font-mono text-[#D89A06] tracking-wider leading-none">Student Portal</span>
              <span className="text-[11px] text-muted-foreground font-medium">{profile?.institutions?.abbreviation || 'UPSA'} · {formatAcademicLevel(profile?.year_of_study, profile?.degree_programme)}</span>
            </div>
          </div>
          <SheetClose className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors cursor-pointer" aria-label="Close menu">
            <X className="w-4 h-4" />
          </SheetClose>
        </div>
        <div className="h-full flex flex-col overflow-y-auto px-3 py-3 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">{children}</div>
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

