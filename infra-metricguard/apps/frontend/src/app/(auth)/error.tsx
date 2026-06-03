"use client";

import { useEffect } from "react";

import { reportClientError } from "@/lib/observability/report-client-error";

// Audit batch rank=79 (R934-followup infra-metricguard audit, LOW).
// Route-group error boundary for /sign-in and /sign-up. Renders without
// re-importing Clerk so a Clerk SDK init failure (or a transient
// /clerk-js/v5/... 5xx) doesn't bounce back through the same broken
// path. Plain JSX, status link, reset button.
export default function AuthError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // eslint-disable-next-line no-console
    console.error("Auth boundary caught:", error);
    reportClientError(error, "route");
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="max-w-md text-center">
        <div className="mb-4 text-4xl">&#x26A0;</div>
        <h1 className="text-xl font-bold text-foreground">
          Sign-in is temporarily unavailable
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Authentication couldn't load right now. Check{" "}
          <a
            href="https://status.metricguard.io"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2"
          >
            status.metricguard.io
          </a>{" "}
          for incidents, or try again.
        </p>
        {error.digest ? (
          <p className="mt-2 font-mono text-xs text-muted-foreground">
            Reference: {error.digest}
          </p>
        ) : null}
        <button
          onClick={reset}
          className="mt-6 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 transition-opacity"
          type="button"
        >
          Try again
        </button>
      </div>
    </div>
  );
}
