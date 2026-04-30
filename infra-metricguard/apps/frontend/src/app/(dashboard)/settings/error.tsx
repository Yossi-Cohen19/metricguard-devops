"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function SettingsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Settings error boundary caught:", error);
  }, [error]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Organization settings, billing, and integrations.
        </p>
      </div>

      <div className="rounded-xl border border-border bg-background p-8 text-center">
        <div className="mb-3 text-3xl">&#x26A0;</div>
        <h2 className="text-lg font-semibold text-foreground">
          Settings could not be loaded
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          There was a problem loading your organization settings. This may be a
          temporary issue with authentication or API connectivity.
        </p>
        {process.env.NODE_ENV === "development" && (
          <pre className="mx-auto mt-4 max-h-40 max-w-lg overflow-auto rounded-lg bg-muted p-3 text-left text-xs text-destructive">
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
