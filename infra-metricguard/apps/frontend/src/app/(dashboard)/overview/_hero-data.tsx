import { Hero, type HeroFinding } from "@/components/hero/hero";
import { HeroRotate } from "@/components/hero/hero-rotate.client";
import { createAnonymizer, type Anonymizer } from "@/lib/demo-mode/anonymize";
import {
  fetchFindingsList,
  fetchFindingDetail,
  fetchOverview,
  fetchTimeline,
  type FindingDetail,
  type FindingSummary,
  type TimelinePoint,
} from "@/lib/api";
import { getOrgLicenseKey } from "@/lib/api-server";
import { readDemoModeCookie } from "@/lib/demo-mode/actions";
import { ServiceUnavailable } from "@/components/dashboard/service-unavailable";

// Plan 4 Phase 3 Inc 6 Task 6.4 (GAP 15) — render-relative formatter.
// date-fns is not in our bundle, so we ship a tiny pure helper that matches
// the assertions in the data-piping test ('2h ago' / '5m ago' / 'just now' /
// 'never'). Deterministic via the optional `now` injection.
function formatRelative(then: Date, now: Date): string {
  const diffMs = now.getTime() - then.getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return "just now";
  const min = Math.floor(diffMs / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d ago`;
  const mo = Math.floor(day / 30);
  if (mo < 12) return `${mo}mo ago`;
  const yr = Math.floor(mo / 12);
  return `${yr}y ago`;
}

// FindingSummary on the real API surface (src/lib/api.ts) omits a few
// legacy hero-only enrichment fields (line_number, monthly_cost,
// variable_name, ssa_trace). The current API carries start_line,
// code_snippet, label_name, and metric_name directly; the old names stay here
// as a compatibility layer for preview/test fixtures.
type HeroSourceFinding = FindingSummary & {
  line_number?: number;
  monthly_cost?: number;
  code_snippet?: string;
  variable_name?: string;
  ssa_trace?: string;
};

function codeFromDetail(detail: FindingDetail | null): string {
  if (!detail) return "";
  const snippet = detail.code_snippet?.trim();
  if (snippet) return snippet;
  if (Array.isArray(detail.code_before) && detail.code_before.length > 0) {
    return detail.code_before.join("\n").trim();
  }
  return "";
}

function languageFromRule(ruleId: string): string {
  const lang = ruleId.split("-")[1]?.toLowerCase() ?? "plaintext";
  const aliases: Record<string, string> = {
    py: "python",
    js: "javascript",
    ts: "typescript",
    go: "go",
    cs: "csharp",
    rs: "rust",
  };
  return aliases[lang] ?? lang;
}

function toHero(f: HeroSourceFinding, detail: FindingDetail | null = null): HeroFinding {
  const dangerVar = f.variable_name ?? f.label_name ?? detail?.label_name ?? detail?.label_or_tag_name ?? "";
  const monthlyCost = Math.round(f.monthly_cost ?? f.estimated_monthly_cost ?? 0);
  const line = f.start_line ?? f.line_number ?? detail?.start_line ?? 0;
  const code = f.code_snippet?.trim() || codeFromDetail(detail);
  const metric = f.metric_name ?? detail?.metric_name ?? "metric label";
  const ssaTrace =
    f.ssa_trace ??
    (dangerVar
      ? `${dangerVar} → ${metric} → cardinality risk`
      : `${f.rule_id} → ${f.classification ?? detail?.classification ?? "engine proof"}`);
  return {
    id: f.id,
    file: `${f.repository}/${f.file_path}`,
    line,
    language: languageFromRule(f.rule_id),
    ruleId: f.rule_id,
    code,
    dangerVar,
    ssaTrace,
    monthlyCost,
    // Plan 4 Phase 3 Inc 6 Task 6.12 (GAP 13) — visible wording is "users"
    // (CFO credibility hook from Spec §5.1) while the underlying math still
    // multiplies series at the $0.006/series/mo Datadog list rate.
    costMath: `~${(monthlyCost / 0.006 / 1e6).toFixed(1)}M users × $0.006/series/mo = $${monthlyCost.toLocaleString()}`,
    vendor: "Datadog",
  };
}

async function enrichHeroFinding(
  licenseKey: string,
  finding: HeroSourceFinding,
): Promise<{ summary: HeroSourceFinding; detail: FindingDetail | null }> {
  if ((finding.start_line ?? finding.line_number ?? 0) > 0 && finding.code_snippet?.trim()) {
    return { summary: finding, detail: null };
  }
  try {
    const detail = await fetchFindingDetail(licenseKey, finding.id);
    return { summary: finding, detail };
  } catch {
    return { summary: finding, detail: null };
  }
}

function anonymizeHero(f: HeroFinding, anon: Anonymizer): HeroFinding {
  const parts = f.file.split('/');
  const repo = parts[0] ?? '';
  const rest = parts.slice(1).join('/');
  const scrubbed = anon.scrub({
    repo,
    file: rest,
    line: f.line,
    identifier: f.dangerVar,
    costPerMonth: f.monthlyCost,
    ruleId: f.ruleId,
  });
  const newFile = `${scrubbed.repo}/${scrubbed.file}`;
  return {
    ...f,
    file: newFile,
    dangerVar: scrubbed.identifier,
    code: f.dangerVar ? f.code.replaceAll(f.dangerVar, scrubbed.identifier) : f.code,
    ssaTrace: f.dangerVar ? f.ssaTrace.replaceAll(f.dangerVar, scrubbed.identifier) : f.ssaTrace,
  };
}

function latestScanRelative(timeline: TimelinePoint[], now: Date): string {
  const latest = timeline
    .map((point) => new Date(point.date))
    .filter((date) => Number.isFinite(date.getTime()))
    .sort((a, b) => b.getTime() - a.getTime())[0];

  return latest ? formatRelative(latest, now) : "recently";
}

export interface HeroDataProps {
  /**
   * Inject "now" for deterministic relative-time assertions in tests.
   * Production code never passes this; the real Server Component reads the
   * server clock at request time.
   */
  now?: Date;
}

export async function HeroData({ now }: HeroDataProps = {}) {
  // Awaited inside <Suspense> in overview/page.tsx; any throw escaping this
  // function lands in (dashboard)/error.tsx and replaces the entire
  // overview route with "Page failed to load". Backend failures render a
  // ServiceUnavailable hero instead of a false no-scans state.
  try {
    const licenseKey = await getOrgLicenseKey();
    if (!licenseKey) return <Hero variant="no-scans" />;

    // Plan 4 Phase 3 Inc 6 Task 6.2 (GAP 11) + Task 6.4 (GAP 15) — fetch in
    // parallel so the no-scans + all-clean branches both have real
    // resolved_savings + last-scan timestamps to render.
    const [findingsRaw, overview, timeline] = await Promise.all([
      fetchFindingsList(licenseKey, { status: "open", sort: "cost", limit: 10 }) as Promise<HeroSourceFinding[]>,
      fetchOverview(licenseKey),
      fetchTimeline(licenseKey, 30),
    ]);
    const findings = findingsRaw ?? [];

    // No scans yet — render the no-scans hero through the full shell
    // (Plan 4 Phase 3 Inc 6 Task 6.2 / GAP 11). Replaces the legacy
    // <EmptyState variant="no-scans"/> early return in overview/page.tsx.
    if (overview && overview.total_scans === 0) {
      return <Hero variant="no-scans" />;
    }

    if (findings.length === 0) {
      // Customer dashboard contract: zero real findings means show the real
      // clean-scan state. Synthetic demo incidents are useful in marketing and
      // previews, but they make the signed-in overview contradict the scan
      // summary ($0 active waste / 0 findings).
      return (
        <Hero
          variant="all-clean"
          savedThisQuarter={overview?.resolved_savings ?? 0}
          lastScanRelative={latestScanRelative(timeline, now ?? new Date())}
          totalScans={overview?.total_scans ?? 0}
          resolvedFindings={overview?.resolved_findings_count ?? 0}
          policyPassRate={overview?.policy_pass_rate ?? 1}
        />
      );
    }

    const demoMode = await readDemoModeCookie();
    const anon = demoMode ? createAnonymizer() : null;
    const enriched = await Promise.all(
      findings.slice(0, 10).map((finding) => enrichHeroFinding(licenseKey, finding)),
    );
    const top10 = enriched.map(({ summary, detail }) => {
      const h = toHero(summary, detail);
      return anon ? anonymizeHero(h, anon) : h;
    });
    return (
      <HeroRotate intervalMs={10_000}>
        {top10.map((f) => (
          <Hero
            key={f.id}
            variant="happy"
            finding={f}
            totalFindings={findings.length}
            demoMode={demoMode}
            initialAtRiskDollars={overview.total_estimated_cost}
          />
        ))}
      </HeroRotate>
    );
  } catch {
    return <ServiceUnavailable surface="Overview hero" />;
  }
}
