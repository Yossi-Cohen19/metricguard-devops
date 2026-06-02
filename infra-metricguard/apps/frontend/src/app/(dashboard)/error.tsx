"use client";

import { useEffect } from "react";
import Link from "next/link";

// Audit batch rank=30 — see app/error.tsx for the Sentry gating contract.
interface SentryLike {
  captureException?: (err: unknown, opts: { tags: Record<string, string> }) => void;
}

function reportToSentry(
  error: Error & { digest?: string },
  boundary: string,
): void {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  (async () => {
    try {
      const sentry = (await import(
        // @ts-expect-error — SDK is install-on-demand per batch rank=30/31.
        "@sentry/nextjs"
      )) as SentryLike;
      sentry.captureException?.(error, {
        tags: { boundary, digest: error.digest ?? "" },
      });
    } catch {
      // SDK not installed yet — no-op.
    }
  })();
}

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Dashboard error boundary caught:", error);
    reportToSentry(error, "dashboard");
  }, [error]);

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="max-w-md text-center">
        <div className="mb-4 text-4xl">&#x26A0;</div>
        <h1 className="text-xl font-bold text-foreground">
          Page failed to load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          An error occurred while loading this page. The sidebar and navigation
          are still available.
        </p>
        {error.digest ? (
          <p className="mt-2 font-mono text-xs text-muted-foreground">
            Reference: {error.digest}
          </p>
        ) : null}
        {process.env.NODE_ENV === "development" && (
          <pre className="mt-4 max-h-40 overflow-auto rounded-lg bg-muted p-3 text-left text-xs text-destructive">
            {error.message}
          </pre>
        )}
        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            onClick={reset}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 transition-opacity"
          >
            Try again
          </button>
          <Link
            href="/overview"
            className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted transition-colors"
          >
            Return to Overview
          </Link>
        </div>
      </div>
    </div>
  );
}
