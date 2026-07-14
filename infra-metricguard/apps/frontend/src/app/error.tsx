"use client";

import { useEffect } from "react";

import { reportClientError } from "@/lib/observability/report-client-error";

// Audit batch rank=30 — Sentry hook is gated on NEXT_PUBLIC_SENTRY_DSN
// and dynamic-imported with a swallow-catch so the SDK install can land
// in a follow-up batch without breaking the build. The error.digest is
// also surfaced in the user copy so support can correlate a report with
// the server-side log line.
//
// rank=78 — also call the cross-boundary reportClientError stub so a
// future single-point wiring (Sentry or an internal /api/vitals-style sink)
// reaches both this and global-error.tsx with one change.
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
      // SDK not installed yet — no-op so the build stays green.
    }
  })();
}

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Root error boundary caught:", error);
    reportToSentry(error, "root");
    reportClientError(error, "root");
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="max-w-md text-center">
        <div className="mb-4 text-4xl">&#x26A0;</div>
        <h1 className="text-xl font-bold text-foreground">
          Something went wrong
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          An unexpected error occurred. Please try again or contact support if
          the problem persists.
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
        <button
          onClick={reset}
          className="mt-6 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 transition-opacity"
        >
          Try again
        </button>
      </div>
    </div>
  );
}
