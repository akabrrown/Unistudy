'use client';

import { useEffect } from 'react';
import { runOfflineDownload } from '@/lib/offlineDownloader';

interface Props {
  userId: string;
}

/**
 * Invisible component — renders nothing, mounts once per dashboard session.
 * After the page is interactive, it kicks off the background offline download
 * in a requestIdleCallback (or setTimeout fallback) so it never competes with
 * the initial render or any user interaction.
 */
export function OfflineDownloadManager({ userId }: Props) {
  useEffect(() => {
    if (!userId) return;

    const run = () => void runOfflineDownload(userId);

    if (typeof requestIdleCallback !== 'undefined') {
      const id = requestIdleCallback(run, { timeout: 8000 });
      return () => cancelIdleCallback(id);
    } else {
      const id = setTimeout(run, 4000);
      return () => clearTimeout(id);
    }
  }, [userId]);

  return null;
}
