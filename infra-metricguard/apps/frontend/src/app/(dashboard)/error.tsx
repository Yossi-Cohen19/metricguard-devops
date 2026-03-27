"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Dashboard error boundary caught:", error);
  }, [error]);

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="max-w-md text-center">
        <div className="mb-4 text-4xl">&#x26A0;</div>
        <h1 className="text-xl font-bold text-[hsl(var(--foreground))]">
          Page failed to load
        </h1>
        <p className="mt-2 text-sm text-[hsl(var(--muted-foreground))]">
          An error occurred while loading this page. The sidebar and navigation
          are still available.
        </p>
        {process.env.NODE_ENV === "development" && (
          <pre className="mt-4 max-h-40 overflow-auto rounded-lg bg-[hsl(var(--muted))] p-3 text-left text-xs text-[hsl(var(--destructive))]">
            {error.message}
          </pre>
        )}
        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            onClick={reset}
            className="rounded-lg bg-[hsl(var(--primary))] px-4 py-2 text-sm font-medium text-[hsl(var(--primary-foreground))] hover:opacity-90 transition-opacity"
          >
            Try again
          </button>
          <Link
            href="/overview"
            className="rounded-lg border border-[hsl(var(--border))] px-4 py-2 text-sm font-medium text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))] transition-colors"
          >
            Return to Overview
          </Link>
        </div>
      </div>
    </div>
  );
}
