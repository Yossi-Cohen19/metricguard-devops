import Link from "next/link";
import { ArrowRight } from "lucide-react";

export function LcflTeaser() {
  return (
    <section
      aria-labelledby="lcfl-teaser-heading"
      className="border-b border-border bg-card/30"
    >
      <div className="mx-auto flex max-w-6xl flex-col items-start gap-4 px-4 py-8 md:flex-row md:items-center md:justify-between md:gap-6 md:px-6">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-6 items-center rounded-full border border-primary/40 bg-primary/10 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
            Enterprise · opt-in per vendor
          </span>
          <p id="lcfl-teaser-heading" className="text-sm leading-relaxed text-foreground md:text-base">
            <strong className="font-semibold">Connect Datadog or Prometheus.</strong>{" "}
            <span className="text-muted-foreground">
              MetricGuard caps SSA-validated findings at NEEDS_REVIEW until your live
              telemetry proves them unbounded. Customers get the static signal AND the
              runtime truth.
            </span>
          </p>
        </div>
        <Link
          href="/docs#live-api"
          className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          Learn how
          <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      </div>
    </section>
  );
}
