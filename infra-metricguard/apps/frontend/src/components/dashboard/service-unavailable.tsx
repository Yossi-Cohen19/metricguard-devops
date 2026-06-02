// Audit batch rank=30 — Service-temporarily-unavailable placeholder.
//
// Distinct from EmptyState. The dashboard's no-scans EmptyState was
// historically rendered both when (a) the API returned [] (genuinely
// empty) AND when (b) the API call threw (outage, transient 5xx, or
// upstream network blip). Conflating the two meant outages looked like
// successful empty datasets to the customer and to dashboards: no
// "something is wrong" signal, no retry prompt, just a flat zero. Reserve
// EmptyState for explicit empty-success — ServiceUnavailable owns the
// outage path with a retry-soon framing.

import { AlertTriangle } from "lucide-react";

interface Props {
  /** Optional surface name shown in the message ("Credits", "Findings"). */
  surface?: string;
}

export function ServiceUnavailable({ surface }: Props) {
  const headline = surface
    ? `${surface} temporarily unavailable`
    : "Service temporarily unavailable";

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center rounded-lg border border-border bg-muted/10 p-8 text-center"
    >
      <AlertTriangle
        aria-hidden="true"
        className="mb-3 h-8 w-8 text-muted-foreground"
      />
      <h2 className="text-base font-medium text-foreground">{headline}</h2>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">
        We could not reach the MetricGuard API. We will retry shortly — if this
        persists, the status page is at{" "}
        <a
          className="underline"
          href="https://status.metricguard.io"
          target="_blank"
          rel="noopener noreferrer"
        >
          status.metricguard.io
        </a>
        .
      </p>
    </div>
  );
}
