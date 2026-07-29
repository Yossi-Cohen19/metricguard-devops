import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import {
  BenchmarkStrip,
  SHOW_BENCHMARK_RESULT_NUMBERS,
} from '@/components/landing/benchmark-strip';

// 2026-07-30: every value in Band B is a measured benchmark RESULT, and all of
// them are on hold until each figure is bound to a dated, approved benchmark
// artifact at the shipping SHA. The band is therefore gated off and the old
// funnel assertions (1,500+ repos, ~5M files, ~258K candidates, 5,667
// TRUE_DANGER, ~$34M/mo, the 95% caption) were removed rather than relaxed:
// asserting those literals is exactly what the claim hold forbids. Restore the
// figures and the layout assertions together when the hold lifts.
describe('BenchmarkStrip — Band B (the OSS-corpus scan funnel)', () => {
  it('is gated off while the benchmark figures are withheld', () => {
    expect(SHOW_BENCHMARK_RESULT_NUMBERS).toBe(false);
  });

  it('renders nothing at all, so no withheld figure reaches the page', () => {
    const { container } = render(<BenchmarkStrip />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is RSC-safe — server-renders to empty markup without client hooks', async () => {
    const { renderToString } = await import('react-dom/server');
    const { BenchmarkStrip } = await import('@/components/landing/benchmark-strip');
    const html = renderToString(<BenchmarkStrip />);
    expect(html).toBe('');
  });
});
