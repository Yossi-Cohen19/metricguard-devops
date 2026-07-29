import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import rulesData from "@/app/(public)/docs/_data/rules.generated.json";
import { SHARED_TRUST_NUMBERS } from "@/lib/marketing/trust-numbers";

/**
 * Public rules reference (P9-DOC-013).
 *
 * Generated MetricGuard finding `docs_url` values point at this page with a
 * per-rule fragment, e.g. `https://metricguard.io/docs/rules/#mg-rs-005`. The
 * rule data is produced offline by `scripts/docs/export_rules_docs_data.py`
 * from the scanner's rule packs and production emitter sources, then committed
 * to `_data/rules.generated.json` (drift-guarded by a Python test). Nothing on
 * this page is a hand-maintained duplicate of rule prose.
 *
 * Every rule renders a stable `id="<lowercase-rule-id>"` anchor and every family
 * renders an `id="<family>"` anchor, so deep links from reports resolve.
 */

type RuleRow = {
  id: string;
  anchor: string;
  title: string;
  severity: string | null;
  severityMode: "fixed" | "evidence-based";
};
type RuleFamily = { id: string; label: string; ruleCount: number; rules: RuleRow[] };

const FAMILIES = rulesData.families as RuleFamily[];

export const metadata: Metadata = {
  title: "Rules reference | MetricGuard",
  description:
    "Every MetricGuard cardinality rule, grouped by language and family, with a " +
    "stable anchor per rule. Findings link here to explain the detected risk.",
  alternates: { canonical: "/docs/rules" },
};

const SEVERITY_STYLES: Record<string, string> = {
  critical: "border-red-500/40 bg-red-500/10 text-red-400",
  high: "border-orange-500/40 bg-orange-500/10 text-orange-400",
  medium: "border-yellow-500/40 bg-yellow-500/10 text-yellow-500",
  low: "border-green-500/40 bg-green-500/10 text-green-500",
  info: "border-blue-500/40 bg-blue-500/10 text-blue-400",
};

function SeverityBadge({ rule }: { rule: RuleRow }) {
  if (rule.severityMode === "evidence-based") {
    const explanation =
      "Severity for this rule is assigned by the analyzer at scan time rather than fixed in the rule pack.";
    return (
      <span
        aria-label={explanation}
        title={explanation}
        className="shrink-0 rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wide text-muted-foreground"
      >
        Evidence-based
      </span>
    );
  }

  const severity = rule.severity ?? "unknown";
  const cls = SEVERITY_STYLES[severity] ?? "border-border/60 bg-muted/40 text-muted-foreground";
  return (
    <span
      aria-label={`Rule severity: ${severity}`}
      title={`Rule severity: ${severity}`}
      className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wide ${cls}`}
    >
      {severity}
    </span>
  );
}

export default function RulesPage() {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-12 md:px-8 md:py-16">
      <Link
        href="/docs"
        className="mb-8 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to docs
      </Link>

      <header id="rules" className="scroll-mt-24">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-primary/80">
          Coverage
        </p>
        <h1 className="text-3xl font-bold tracking-tight md:text-4xl">Rules reference</h1>
        <p className="mt-3 max-w-2xl text-sm text-muted-foreground md:text-base">
          Browse {rulesData.ruleCount.toLocaleString()} rules generated from the same rule packs
          and analyzer sources used by the scanner. This catalog counts every addressable rule
          identifier, so it is larger than the {SHARED_TRUST_NUMBERS.rulesCount} pattern rules
          quoted elsewhere on the site: that figure counts only the declarative rule-pack entries,
          while the catalog also includes the rule identifiers emitted programmatically by the
          SSA, data-flow, and cloud SDK analyzers. Every finding links to a stable rule anchor
          here. Some rules have a fixed severity. For evidence-based rules, the analyzer assigns
          severity at scan time; each finding also records the source, sink, and proof evidence
          established during the scan. For remediation guidance and code examples, run{" "}
          <code className="rounded bg-muted/50 px-1 py-0.5 font-mono text-xs">
            metricguard rules explain &lt;RULE-ID&gt;
          </code>.
        </p>
      </header>

      <nav aria-label="Rule families" className="mt-8 flex flex-wrap gap-2">
        {FAMILIES.map((fam) => (
          <a
            key={fam.id}
            href={`#${fam.id}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card/30 px-3 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            {fam.label}
            <span className="tabular-nums text-muted-foreground/70">{fam.ruleCount}</span>
          </a>
        ))}
      </nav>

      <div className="mt-10 space-y-8">
        {FAMILIES.map((fam) => (
          <section key={fam.id} id={fam.id} className="scroll-mt-24">
            <details open className="group">
              <summary className="flex cursor-pointer items-baseline justify-between gap-3 border-b border-border/50 pb-2">
                <h2 className="text-xl font-semibold tracking-tight md:text-2xl">{fam.label}</h2>
                <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                  {fam.ruleCount} {fam.ruleCount === 1 ? "rule" : "rules"}
                </span>
              </summary>
              <ul className="mt-3 divide-y divide-border/30">
                {fam.rules.map((rule) => (
                  <li
                    key={rule.id}
                    id={rule.anchor}
                    className="flex scroll-mt-24 flex-col gap-1 py-2.5 sm:flex-row sm:items-baseline sm:gap-3"
                  >
                    <div className="flex shrink-0 items-center gap-2">
                      <code className="font-mono text-xs font-semibold text-foreground">
                        {rule.id}
                      </code>
                      <SeverityBadge rule={rule} />
                    </div>
                    <span className="text-sm leading-relaxed text-muted-foreground">
                      {rule.title}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          </section>
        ))}
      </div>
    </main>
  );
}
