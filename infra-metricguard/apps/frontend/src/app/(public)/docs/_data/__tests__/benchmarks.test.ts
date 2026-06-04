import { describe, it, expect } from 'vitest';
import { BENCHMARKS, BENCHMARK_META } from '../benchmarks';

describe('docs/_data/benchmarks', () => {
  it('freezes the 5 spec-§7.4 repos in display order', () => {
    expect(BENCHMARKS.map((b) => b.repo)).toEqual([
      'vault', 'cortex', 'weaviate', 'datadog-agent', 'kubernetes',
    ]);
  });
  it('every row has positive numeric fields and a non-empty language tag', () => {
    for (const b of BENCHMARKS) {
      expect(b.scanSeconds).toBeGreaterThan(0);
      expect(b.repoSizeMB).toBeGreaterThan(0);
      expect(b.primaryLanguage.length).toBeGreaterThan(0);
    }
  });
  it('meta line is the exact spec-§7.4 attribution string', () => {
    expect(BENCHMARK_META.cliVersion).toBe('v1.0.0');
    expect(BENCHMARK_META.hardware).toBe('Apple M4');
    expect(BENCHMARK_META.cores).toBe(10);
    expect(/^\d{4}-\d{2}-\d{2}$/.test(BENCHMARK_META.benchmarkedOn)).toBe(true);
  });
});
