// One typed source of truth for the "See it run" scene.
// Numbers are REAL, sourced from a genuine `metricguard scan`; the repo
// is shown under an anonymized label. See PROVENANCE.

export const PROVENANCE =
  'Real metricguard v1.0.0 scan (artifact: check.md, repos_with_active_findings_r953/A/argo-cd, ' +
  '2026-06-14, duration 837.26s). Shown under an anonymized repo label.';

export const COMMAND = 'metricguard scan . --workers 10 --upload --fail-on high';

export interface SignalBucket {
  count: number;
  monthlyUsd: number;
  annualUsd: number;
}

export interface LangRow { lang: string; icon: string; count: number }

export interface EngineLayer { name: string; engines: { name: string; desc: string }[] }

export const ENGINE_LAYERS: EngineLayer[] = [
  { name: 'Layer 1 · Pattern Scan', engines: [{ name: 'Semgrep AST', desc: '2000+ Rules, 22 Languages' }] },
  { name: 'Layer 2 · Data Flow Analysis', engines: [
    { name: '22 DFA Engines', desc: 'Non Boundedness Proof' },
    { name: 'Cloud SDK', desc: 'AWS, GCP, Azure scanners' },
  ] },
  { name: 'Layer 3 · Deep Analysis', engines: [{ name: 'Inter-Procedural Analyzers (2)', desc: 'Go, TS/JS' }] },
  { name: 'Layer 4 · Precision', engines: [{ name: 'Signal Classifier', desc: 'True_Danger, Need_Review, Noise' }] },
  { name: 'Layer 5 · Live Cardinality', engines: [
    { name: 'LCFL (8 providers)', desc: 'Prometheus, Datadog, CloudWatch, GCP, Azure, Grafana Mimir/Tempo, SigNoz' },
  ] },
];

export const FILE_DISCOVERY: LangRow[] = [
  { lang: 'YAML', icon: '📋', count: 558 },
  { lang: 'Go', icon: '🐹', count: 532 },
  { lang: 'Lua', icon: '🌙', count: 366 },
  { lang: 'TypeScript', icon: '🔷', count: 196 },
  { lang: 'Shell', icon: '🐚', count: 50 },
  { lang: 'JSON', icon: '📦', count: 16 },
  { lang: 'JavaScript', icon: '🟨', count: 6 },
  { lang: 'TOML', icon: '⚙️', count: 2 },
];

const m = (count: number, monthlyUsd: number): SignalBucket =>
  ({ count, monthlyUsd, annualUsd: Math.round(monthlyUsd * 12 * 100) / 100 });

export const SCAN = {
  repoLabel: 'example-service',
  grade: 'F' as const,
  filesScanned: 1726,
  scanTasks: 2468,
  totalFindings: 227,
  ssaValidated: 102,
  workers: 10,
  quickWin: { ruleId: 'MG-GO-SSA-004', monthlyUsd: 3250, effort: 'MODERATE', minutes: 90 },
  trueDanger: m(107, 244660.26),
  needsReview: m(2, 3315.0),
  noise: m(118, 285392.48),
  policy: { failOn: 'high', blocked: true, highCount: 99, criticalCount: 5 },
};

export function fmtMonthly(): string {
  return `$${Math.round(SCAN.trueDanger.monthlyUsd).toLocaleString('en-US')}/mo`;
}
export function fmtAnnual(): string {
  const millions = SCAN.trueDanger.annualUsd / 1_000_000;
  return `$${millions.toFixed(2)}M/yr`;
}
