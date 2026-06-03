// report-client-error.ts
//
// Single-point sink for client-side error reports. Today it is a no-op
// stub — both src/app/error.tsx and src/app/global-error.tsx call
// reportClientError(err) on mount so the actual wire-up (Sentry,
// PostHog, internal /api/vitals-style endpoint) can land in a single
// follow-up batch without touching every error boundary again.
//
// Audit batch rank=78 (R934-followup infra-metricguard audit, MEDIUM).

export interface ReportableError extends Error {
  digest?: string;
}

export function reportClientError(
  err: ReportableError,
  boundary: 'root' | 'global' | 'route' = 'root',
): void {
  // Intentional no-op. A future batch wires this to the chosen sink.
  // Logging to console.error is kept at the call sites so dev still
  // sees the trace immediately.
  void err;
  void boundary;
}
