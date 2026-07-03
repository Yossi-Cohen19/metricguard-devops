import Link from "next/link";
import { ArrowRight } from "lucide-react";

export function LcflTeaser() {
  return (
    <section
      aria-labelledby="lcfl-teaser-heading"
      className="relative border-b border-border bg-card/30"
    >
      {/* Top-edge emerald sheen — visually links this band to the ROI card above
          so the page reads as "heuristic estimate above → how it becomes live
          vendor-backed evidence here." */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/40 to-transparent"
      />
      <div className="mx-auto flex max-w-6xl flex-col items-start gap-4 px-4 py-8 md:flex-row md:items-center md:justify-between md:gap-6 md:px-6">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <span className="inline-flex h-6 w-fit shrink-0 items-center rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
            Enterprise · opt-in per vendor
          </span>
          <p id="lcfl-teaser-heading" className="text-sm leading-relaxed text-foreground md:text-base">
            <strong className="font-semibold text-foreground">Connect live telemetry, only when you opt in.</strong>{" "}
            <span className="text-muted-foreground">
              Enterprise scanner-side live APIs are off by default. Enable Datadog, Prometheus,
              CloudWatch, GCP, Azure, Mimir, Tempo, or SigNoz explicitly with{" "}
              <code className="rounded bg-white/[0.04] px-1 py-0.5 font-mono text-xs text-emerald-300">
                MG_&lt;VENDOR&gt;_ENABLED=1
              </code>
              ; dashboard-managed setup covers Datadog, Prometheus, CloudWatch,
              GCP, Azure, Grafana Mimir, Grafana Tempo, and SigNoz. MetricGuard keeps SSA-validated findings in NEEDS_REVIEW until
              runtime cardinality proves the risk.
            </span>
          </p>
        </div>
        <Link
          href="/docs#live-api"
          className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-emerald-300 underline-offset-4 hover:underline"
        >
          Learn how
          <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      </div>
    </section>
  );
}
