import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BenchmarkStrip } from '@/components/landing/benchmark-strip';

describe('BenchmarkStrip — Band B (the OSS-corpus scan funnel)', () => {
  it('renders the 5 funnel blocks under a "The benchmark" eyebrow', () => {
    render(<BenchmarkStrip />);
    expect(screen.getAllByTestId('benchmark-strip-token')).toHaveLength(5);
    expect(screen.getByTestId('benchmark-strip-eyebrow')).toHaveTextContent(/the benchmark/i);
  });

  it('reads as a funnel: repos → files → candidates → TRUE_DANGER → modeled $', () => {
    const { container } = render(<BenchmarkStrip />);
    const blocks = Array.from(
      container.querySelectorAll<HTMLDivElement>('[data-testid="benchmark-strip-token"]'),
    );
    const observed = blocks.map((b) => ({
      value: b.querySelector('[data-testid="benchmark-strip-value"]')?.textContent,
      label: b.querySelector('[data-testid="benchmark-strip-label"]')?.textContent?.trim(),
      hasIcon: b.querySelector('[data-testid="benchmark-strip-label"] svg') !== null,
    }));
    expect(observed).toEqual([
      { value: '1,500+',   label: 'OSS Repos scanned', hasIcon: true },
      { value: '~5M',      label: 'Files',             hasIcon: true },
      { value: '~258K',    label: 'Candidates',        hasIcon: true },
      { value: '5,667',    label: 'TRUE_DANGER',       hasIcon: true },
      { value: '~$34M/mo', label: 'Modeled $ / mo',    hasIcon: true },
    ]);
    // 4 funnel-flow arrows between the 5 blocks (desktop).
    expect(screen.getAllByTestId('benchmark-strip-arrow')).toHaveLength(4);
  });

  it('accents the TRUE_DANGER count in rose to draw the eye to the real threats', () => {
    const { container } = render(<BenchmarkStrip />);
    const danger = Array.from(
      container.querySelectorAll<HTMLElement>('[data-testid="benchmark-strip-value"]'),
    ).find((el) => el.textContent === '5,667');
    expect(danger?.className).toMatch(/from-rose/);
  });

  it('keeps the suppression % and the "modeled / illustrative" disclaimer in the caption', () => {
    render(<BenchmarkStrip />);
    expect(screen.getByText(/95%/)).toBeInTheDocument();
    expect(screen.getByText(/proven safe/i)).toBeInTheDocument();
    expect(screen.getByText(/modeled at vendor list prices/i)).toBeInTheDocument();
    expect(screen.getByText(/illustrative, not billed/i)).toBeInTheDocument();
  });

  it('is RSC-safe — server-renders the benchmark values without client hooks', async () => {
    const { renderToString } = await import('react-dom/server');
    const { BenchmarkStrip } = await import('@/components/landing/benchmark-strip');
    const html = renderToString(<BenchmarkStrip />);
    expect(html).toContain('5,667');
    expect(html).toContain('~$34M/mo');
    expect(html).toContain('TRUE_DANGER');
    expect(html).toContain('The benchmark');
  });
});
