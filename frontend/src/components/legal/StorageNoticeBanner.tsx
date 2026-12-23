'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Cookie, X } from 'lucide-react';

const NOTICE_ACK_KEY = 'unistudy_storage_notice_ack_v1';
const NOTICE_ACK_COOKIE = 'unistudy_storage_notice_ack';

/**
 * Reads the acknowledgement from localStorage first, then from a first-party
 * cookie. localStorage can be blocked/cleared (private mode, extensions,
 * storage pressure), which previously made this banner reappear forever.
 */
function hasAcknowledged(): boolean {
  try {
    if (window.localStorage.getItem(NOTICE_ACK_KEY)) return true;
  } catch {
    // storage blocked
  }
  return document.cookie
    .split(';')
    .some((part) => part.trim().startsWith(`${NOTICE_ACK_COOKIE}=`));
}

function persistAcknowledgement() {
  const value = new Date().toISOString();
  try {
    window.localStorage.setItem(NOTICE_ACK_KEY, value);
  } catch {
    // Ignore storage errors – the cookie below is the fallback
  }
  try {
    document.cookie = `${NOTICE_ACK_COOKIE}=${encodeURIComponent(value)}; Max-Age=31536000; Path=/; SameSite=Lax`;
  } catch {
    // Ignore cookie errors
  }
}

/**
 * Lightweight, non-blocking disclosure banner for strictly essential auth cookies
 * and local IndexedDB offline study storage. Zero tracking scripts are loaded.
 */
export function StorageNoticeBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(!hasAcknowledged());
  }, []);

  const dismiss = () => {
    persistAcknowledgement();
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <aside
      aria-label="Essential cookies and offline storage notice"
      className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-5 sm:max-w-md z-40 rounded-xl border border-border/90 bg-white/95 dark:bg-[#0A0A28]/95 backdrop-blur-md shadow-lg p-4 text-xs text-foreground"
    >
      <div className="flex items-start gap-3">
        <div className="w-8 h-8 rounded-lg bg-[#00004E]/10 dark:bg-[#D89A06]/15 text-[#00004E] dark:text-[#D89A06] flex items-center justify-center shrink-0 mt-0.5">
          <Cookie className="w-4 h-4" />
        </div>
        <div className="flex-1 space-y-2">
          <p className="leading-relaxed text-muted-foreground">
            <strong className="text-foreground">Essential cookies &amp; offline storage:</strong>{' '}
            UniStudy uses session cookies to keep you signed in and local IndexedDB storage for offline revision—with zero ad trackers.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={dismiss}
              className="inline-flex items-center rounded-lg bg-[#00004E] hover:bg-[#000038] text-white dark:bg-[#D89A06] dark:text-[#00004E] dark:hover:bg-[#c48b05] px-3 py-1.5 font-semibold transition-colors cursor-pointer"
            >
              Got it
            </button>
            <Link
              href="/cookies"
              className="font-semibold text-[#00004E] dark:text-[#D89A06] hover:underline"
            >
              Cookie &amp; Storage Policy
            </Link>
          </div>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss storage notice"
          className="text-muted-foreground hover:text-foreground p-1 rounded-md transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </aside>
  );
}
