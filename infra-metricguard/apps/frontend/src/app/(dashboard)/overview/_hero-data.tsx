import { Hero, type HeroFinding } from "@/components/hero/hero";
import { HeroRotate } from "@/components/hero/hero-rotate.client";
import { createAnonymizer, type Anonymizer } from "@/lib/demo-mode/anonymize";
import { fetchFindingsList, type FindingSummary } from "@/lib/api";
import { getOrgLicenseKey } from "@/lib/api-server";
import { readDemoModeCookie } from "@/lib/demo-mode/actions";

// FindingSummary on the real API surface (src/lib/api.ts) omits a few
// hero-only enrichment fields (line_number, monthly_cost, code_snippet,
// variable_name, ssa_trace). These travel as optional sidecars on hero
// renders today; we widen the type locally and fall back to safe defaults
// so the real API contract stays unchanged.
type HeroSourceFinding = FindingSummary & {
  line_number?: number;
  monthly_cost?: number;
  code_snippet?: string;
  variable_name?: string;
  ssa_trace?: string;
};

function toHero(f: HeroSourceFinding): HeroFinding {
  const dangerVar = f.variable_name ?? "";
  const monthlyCost = Math.round(f.monthly_cost ?? f.estimated_monthly_cost ?? 0);
  return {
    id: f.id,
    file: `${f.repository}/${f.file_path}`,
    line: f.line_number ?? 0,
    language: f.rule_id.split("-")[1]?.toLowerCase() ?? "plaintext",
    ruleId: f.rule_id,
    code: f.code_snippet ?? "",
    dangerVar,
    ssaTrace: f.ssa_trace ?? `${dangerVar} → label → [∞ cardinality]`,
    monthlyCost,
    costMath: `~${(monthlyCost / 0.006 / 1e6).toFixed(1)}M series × $0.006/series/mo = $${monthlyCost.toLocaleString()}`,
    vendor: "Datadog",
  };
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

export async function HeroData() {
  // Awaited inside <Suspense> in overview/page.tsx; any throw escaping this
  // function lands in (dashboard)/error.tsx and replaces the entire
  // overview route with "Page failed to load". Degrade to <Hero
  // variant="no-scans" /> on any backend failure (API 5xx, auth glitch,
  // license-key fetch transient).
  try {
    const licenseKey = await getOrgLicenseKey();
    if (!licenseKey) return <Hero variant="no-scans" />;
    const findings = (await fetchFindingsList(licenseKey, { status: "open" })) as HeroSourceFinding[];
    if (!findings || findings.length === 0)
      return <Hero variant="all-clean" savedThisQuarter={0} lastScanRelative="never" />;

    const demoMode = await readDemoModeCookie();
    const anon = demoMode ? createAnonymizer() : null;
    const top10 = findings.slice(0, 10).map((f) => {
      const h = toHero(f);
      return anon ? anonymizeHero(h, anon) : h;
    });
    return (
      <HeroRotate intervalMs={10_000}>
        {top10.map((f) => (
          <Hero key={f.id} variant="happy" finding={f} totalFindings={findings.length} demoMode={demoMode} />
        ))}
      </HeroRotate>
    );
  } catch {
    return <Hero variant="no-scans" />;
  }
}
