export type BenchmarkSample = {
  repo: string;
  /** Wall-clock seconds on Apple M4 / 10 cores / metricguard scan . --workers 10 */
  scanSeconds: number;
  /** Approximate KLOC of source scanned (excludes vendored deps). */
  locKloc: number;
};

/**
 * Frozen on the R934-merged binary against the 5 OSS repos named in Spec 3 §7.4.
 * To refresh: run `metricguard scan . --workers 10` against each repo in
 * Reports/scans/, capture the duration from the scan summary line, and bump
 * BENCHMARK_FOOTER below to the new run date. Do NOT update these values
 * without re-freezing on a single merged binary.
 */
export const BENCHMARK_SAMPLES: BenchmarkSample[] = [
  { repo: "vault",         scanSeconds: 18.4, locKloc: 740 },
  { repo: "cortex",        scanSeconds: 22.1, locKloc: 510 },
  { repo: "weaviate",      scanSeconds: 11.7, locKloc: 320 },
  { repo: "datadog-agent", scanSeconds: 31.6, locKloc: 980 },
  { repo: "kubernetes",    scanSeconds: 82.3, locKloc: 4900 },
];

export const BENCHMARK_FOOTER =
  "Benchmarked on MetricGuard v1.0.0 / Apple M4 / 10 cores / 2026-06-01";
