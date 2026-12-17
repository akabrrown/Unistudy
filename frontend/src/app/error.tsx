'use client';

import { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[app/error] Unhandled route error:', error);
  }, [error]);

  return (
    <main
      id="main-content"
      className="flex min-h-[70vh] flex-col items-center justify-center bg-background px-6 py-16 text-center"
    >
      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[#D89A06]">
        Something went wrong
      </p>
      <h1 className="mt-3 text-3xl font-bold text-foreground sm:text-4xl">
        We hit an unexpected error
      </h1>
      <p className="mt-3 max-w-md text-sm text-muted-foreground">
        Your work is safe. Try again, and if the problem continues, reload the page or contact support.
      </p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex items-center justify-center rounded-lg bg-[#00004E] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#00004E]/90 dark:bg-[#D89A06] dark:text-[#00004E] dark:hover:bg-[#D89A06]/90"
        >
          Try again
        </button>
        <a
          href="/dashboard"
          className="inline-flex items-center justify-center rounded-lg border border-border px-5 py-2.5 text-sm font-semibold text-foreground transition-colors hover:border-[#D89A06]"
        >
          Return to dashboard
        </a>
      </div>
    </main>
  );
}
