import Link from "next/link";
import { DOCS_RULE_PREFIXES } from "@/app/(public)/docs/_data/rule-prefixes";

/** Total width of the SVG severity bar in px. */
const BAR_W = 120;
const BAR_H = 6;

/** Severity-density colours: info → low → medium → high → critical. */
const BUCKET_COLORS = ["#3b82f6", "#22c55e", "#eab308", "#f97316", "#ef4444"] as const;

function SeverityBar({ buckets }: { buckets: [number, number, number, number, number] }) {
  const total = buckets.reduce((s, n) => s + n, 0);
  if (total === 0) return null;

  let x = 0;
  const rects = buckets.map((n, i) => {
    if (n === 0) return null;
    const w = Math.max(2, Math.round((n / total) * BAR_W));
    const rect = (
      <rect
        key={i}
        x={x}
        y={0}
        width={w}
        height={BAR_H}
        fill={BUCKET_COLORS[i]}
      />
    );
    x += w;
    return rect;
  });

  return (
    <svg
      width={BAR_W}
      height={BAR_H}
      aria-hidden="true"
      className="rounded-full overflow-hidden"
    >
      {rects}
    </svg>
  );
}

/**
 * Pure RSC — no client JS.
 * Renders a 7-card grid of rule-prefix anchors for SEO indexing and docs navigation.
 */
export function RulesTeaserGrid() {
  return (
    <div
      className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      data-testid="rules-teaser-grid"
    >
      {DOCS_RULE_PREFIXES.map((rp) => (
        <Link
          key={rp.id}
          href={rp.href}
          className="group flex flex-col gap-3 rounded-xl border border-border/50 bg-card/30 p-5 transition-colors hover:border-primary/40 hover:bg-card/60"
          aria-label={`${rp.label} — ${rp.count} rules`}
        >
          {/* Language badge */}
          <span className="inline-flex w-fit items-center rounded-full border border-border/60 bg-muted/40 px-2.5 py-0.5 font-mono text-[11px] text-muted-foreground">
            {rp.language}
          </span>

          {/* Label + count */}
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-semibold leading-tight text-foreground group-hover:text-primary transition-colors">
              {rp.label}
            </span>
            <span
              className="shrink-0 tabular-nums text-xs text-muted-foreground"
              aria-label={`${rp.count} rules`}
            >
              {rp.count.toLocaleString()}
            </span>
          </div>

          {/* Blurb */}
          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {rp.blurb}
          </p>

          {/* Severity bar */}
          <div className="mt-auto pt-1">
            <SeverityBar buckets={rp.severityBuckets} />
            <p className="mt-1 text-[10px] text-muted-foreground/60">
              info → critical severity distribution
            </p>
          </div>
        </Link>
      ))}
    </div>
  );
}
