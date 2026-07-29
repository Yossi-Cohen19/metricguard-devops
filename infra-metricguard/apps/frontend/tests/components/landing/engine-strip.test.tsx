import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { EngineStrip } from '@/components/landing/engine-strip';
import { SHARED_TRUST_NUMBERS as S } from '@/lib/marketing/trust-numbers';

// 2026-07-30: the band carried 5 tokens until the measured-precision figure
// was withheld pending an approved benchmark artifact. The remaining 4 are
// capability-inventory facts.
describe('EngineStrip — Band A (the engine facts)', () => {
  it('renders exactly 4 distinct metric blocks under a "The engine" eyebrow', () => {
    render(<EngineStrip />);
    expect(screen.getAllByTestId('engine-strip-token')).toHaveLength(4);
    expect(screen.getByTestId('engine-strip-eyebrow')).toHaveTextContent(/the engine/i);
  });

  it('renders the engine (value, label) pairs with correct Lucide icons', () => {
    const { container } = render(<EngineStrip />);
    const blocks = Array.from(
      container.querySelectorAll<HTMLDivElement>('[data-testid="engine-strip-token"]'),
    );
    const observed = blocks.map((b) => {
      const value = b.querySelector('[data-testid="engine-strip-value"]')?.textContent;
      const label = b.querySelector('[data-testid="engine-strip-label"]')?.textContent?.trim();
      const iconClass = b.querySelector('[data-testid="engine-strip-label"] svg')?.getAttribute('class') ?? '';
      return { value, label, iconClass };
    });
    expect(observed).toEqual([
      { value: '22',             label: 'Languages', iconClass: expect.stringContaining('lucide-terminal') },
      { value: S.platforms,      label: 'Platforms', iconClass: expect.stringContaining('lucide-boxes') },
      { value: S.rulesCount,     label: 'Rules',     iconClass: expect.stringContaining('lucide-shield-check') },
      { value: '22 DFA + 5 SSA', label: 'Engines',   iconClass: expect.stringContaining('lucide-cpu') },
    ]);
  });

  it('carries NO benchmark number — measured results are withheld', () => {
    render(<EngineStrip />);
    expect(screen.queryByText(/OSS Repos/)).not.toBeInTheDocument();
    expect(screen.queryByText('Precision')).not.toBeInTheDocument();
  });

  it('is RSC-safe — server-renders the engine values without client hooks', async () => {
    const { renderToString } = await import('react-dom/server');
    const { EngineStrip } = await import('@/components/landing/engine-strip');
    const html = renderToString(<EngineStrip />);
    expect(html).toContain('Languages');
    expect(html).toContain('Platforms');
    expect(html).not.toContain('Precision');
    expect(html).not.toContain('OSS Repos');
  });
});
