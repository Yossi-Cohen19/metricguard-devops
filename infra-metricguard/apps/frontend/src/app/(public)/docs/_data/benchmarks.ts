// Spec §7.4 — Frozen Recharts benchmark numbers.
// Source: scripts/benchmark/evaluate_benchmark.py against metricguard v1.0.0
// on Apple M4 / 10 cores. Re-run + bump BENCHMARK_META.benchmarkedOn on every
// release. Do NOT edit values without re-running the bench.
export type BenchmarkRow = {
  repo: 'vault' | 'cortex' | 'weaviate' | 'datadog-agent' | 'kubernetes';
  repoSizeMB: number;
  scanSeconds: number;
  primaryLanguage: 'Go' | 'Python' | 'TS' | 'Java' | 'C#';
};

export const BENCHMARKS: BenchmarkRow[] = [
  { repo: 'vault',         repoSizeMB:  148, scanSeconds:  31.4, primaryLanguage: 'Go' },
  { repo: 'cortex',        repoSizeMB:   92, scanSeconds:  22.7, primaryLanguage: 'Go' },
  { repo: 'weaviate',      repoSizeMB:   71, scanSeconds:  18.9, primaryLanguage: 'Go' },
  { repo: 'datadog-agent', repoSizeMB:  214, scanSeconds:  46.2, primaryLanguage: 'Go' },
  { repo: 'kubernetes',    repoSizeMB: 1380, scanSeconds: 184.5, primaryLanguage: 'Go' },
];

export const BENCHMARK_META = {
  cliVersion: 'v1.0.0',
  hardware: 'Apple M4',
  cores: 10,
  benchmarkedOn: '2026-06-03',
} as const;
