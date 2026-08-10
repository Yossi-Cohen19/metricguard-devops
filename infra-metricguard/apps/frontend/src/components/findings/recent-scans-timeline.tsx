import Link from "next/link";
import { AlertCircle, ArrowRight, CheckCircle2, Clock, SearchCheck } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { RecentReportSummary, ReportParseState } from "@/lib/api";

export interface RecentScansTimelineProps {
  scans?: ReadonlyArray<RecentReportSummary>;
  unavailable?: boolean;
}

const STATE_COPY: Record<ReportParseState, {
  title: (count: number) => string;
  description: string;
  icon: typeof CheckCircle2;
  iconClass: string;
}> = {
  clean: {
    title: () => "Upload complete",
    description: "The report was processed successfully and has no findings to review.",
    icon: CheckCircle2,
    iconClass: "text-emerald-600 dark:text-emerald-400",
  },
  findings: {
    title: (count) => `${count} ${count === 1 ? "finding" : "findings"} ready to review`,
    description: "MetricGuard processed the report and added its findings to the dashboard.",
    icon: SearchCheck,
    iconClass: "text-primary",
  },
  needs_attention: {
    title: () => "Upload needs attention",
    description: "MetricGuard received the report, but could not finish preparing all findings for the dashboard.",
    icon: AlertCircle,
    iconClass: "text-amber-600 dark:text-amber-400",
  },
};

function receivedLabel(value: string): string {
  const received = new Date(value);
  if (Number.isNaN(received.getTime())) return "Received recently";
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(received);
}

export function RecentScansTimeline({ scans = [], unavailable = false }: RecentScansTimelineProps) {
  return (
    <Card
      data-testid="recent-scans-timeline"
      className="p-4"
      aria-label="Recent uploads"
    >
      <div className="mb-3 flex items-center gap-2">
        <Clock aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold">Recent uploads</h3>
      </div>
      {unavailable ? (
        <div data-testid="recent-uploads-unavailable" className="rounded-md border border-dashed p-4">
          <p className="text-sm font-medium">Recent uploads are temporarily unavailable.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Refresh the page. If this continues, email{" "}
            <a className="font-medium text-foreground underline" href="mailto:support@metricguard.io">
              support@metricguard.io
            </a>
            .
          </p>
        </div>
      ) : scans.length === 0 ? (
        <div data-testid="no-upload-state" className="rounded-md border border-dashed p-4">
          <p className="text-sm font-medium">No scans have been uploaded yet.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Run MetricGuard locally or in CI, then add{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">--upload</code>{" "}
            when you are ready to send the report.
          </p>
          <Link
            href="/settings#license-key"
            className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
          >
            Set up your first upload
            <ArrowRight aria-hidden="true" className="h-3 w-3" />
          </Link>
        </div>
      ) : (
        <ol className="space-y-2">
          {scans.map((scan) => {
            const state = STATE_COPY[scan.parse_state] ?? STATE_COPY.needs_attention;
            const memoryLimitedModules = scan.scan_health?.coverage_degraded
              ? (scan.scan_health.memory_limited_modules ?? [])
              : [];
            const memoryCoveragePartial = memoryLimitedModules.length > 0;
            const Icon = memoryCoveragePartial ? AlertCircle : state.icon;
            const iconClass = memoryCoveragePartial
              ? "text-amber-600 dark:text-amber-400"
              : state.iconClass;
            const revision = [
              scan.branch ? `branch ${scan.branch}` : undefined,
              scan.commit_sha ? `commit ${scan.commit_sha.slice(0, 12)}` : undefined,
            ].filter(Boolean).join(", ");
            return (
              <li
                key={scan.id}
                data-testid={`recent-report-${scan.parse_state}`}
                data-scan-health={memoryCoveragePartial ? "degraded" : "healthy"}
                className={memoryCoveragePartial
                  ? "rounded-md border border-amber-300/80 bg-amber-50/50 px-3 py-3 dark:border-amber-700/80 dark:bg-amber-950/20"
                  : "rounded-md border border-border/80 bg-muted/10 px-3 py-3"}
              >
                <div className="flex items-start gap-3">
                  <Icon aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${iconClass}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <p className="text-sm font-medium">{state.title(scan.finding_count)}</p>
                      <time className="text-xs text-muted-foreground" dateTime={scan.received_at}>
                        {receivedLabel(scan.received_at)} UTC
                      </time>
                    </div>
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                      {memoryCoveragePartial
                        ? "MetricGuard processed the report, but Go SSA coverage was partial."
                        : state.description}
                    </p>
                    {memoryLimitedModules.map((module) => (
                      <p
                        key={`${module.module}:${module.packages_completed}:${module.packages_total}`}
                        className="mt-2 text-sm font-medium leading-relaxed text-amber-800 dark:text-amber-300"
                      >
                        {module.message}
                      </p>
                    ))}
                    <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
                      {scan.repository || "Repository metadata hidden"}
                      {revision ? `, ${revision}` : ""}
                    </p>
                    {scan.parse_state === "needs_attention" && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Keep your local report and email{" "}
                        <a className="font-medium text-foreground underline" href="mailto:support@metricguard.io">
                          support@metricguard.io
                        </a>{" "}
                        for help. Do not include the report or a license key unless support asks for it through an approved channel.
                      </p>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}
