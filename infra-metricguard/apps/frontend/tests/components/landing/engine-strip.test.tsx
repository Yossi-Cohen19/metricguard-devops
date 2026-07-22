import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { EngineStrip } from '@/components/landing/engine-strip';
import { SHARED_TRUST_NUMBERS as S } from '@/lib/marketing/trust-numbers';

describe('EngineStrip — Band A (the engine facts)', () => {
  it('renders exactly 5 distinct metric blocks under a "The engine" eyebrow', () => {
    render(<EngineStrip />);
    expect(screen.getAllByTestId('engine-strip-token')).toHaveLength(5);
    expect(screen.getByTestId('engine-strip-eyebrow')).toHaveTextContent(/the engine/i);
  });

  it('renders the 5 engine (value, label) pairs with correct Lucide icons', () => {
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
      { value: '40+',            label: 'Platforms', iconClass: expect.stringContaining('lucide-boxes') },
      { value: S.rulesCount,     label: 'Rules',     iconClass: expect.stringContaining('lucide-shield-check') },
      { value: '22 DFA + 5 SSA', label: 'Engines',   iconClass: expect.stringContaining('lucide-cpu') },
      { value: '94.82%',         label: 'Precision', iconClass: expect.stringContaining('lucide-target') },
    ]);
  });

  it('carries NO benchmark/OSS-repo number — those belong to Band B', () => {
    render(<EngineStrip />);
    expect(screen.queryByText(/OSS Repos/)).not.toBeInTheDocument();
    expect(screen.queryByText('1,500+')).not.toBeInTheDocument();
  });

  it('is RSC-safe — server-renders the engine values without client hooks', async () => {
    const { renderToString } = await import('react-dom/server');
    const { EngineStrip } = await import('@/components/landing/engine-strip');
    const html = renderToString(<EngineStrip />);
    expect(html).toContain('94.82%');
    expect(html).toContain('Languages');
    expect(html).toContain('Platforms');
    expect(html).not.toContain('OSS Repos');
  });
});
