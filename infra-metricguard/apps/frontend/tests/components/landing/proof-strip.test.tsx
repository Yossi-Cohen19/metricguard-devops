import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ProofStrip } from '@/components/landing/proof-strip';
import { SHARED_TRUST_NUMBERS as S } from '@/lib/marketing/trust-numbers';

describe('ProofStrip — 5-block premium metrics row with gradient + dividers + icons', () => {
  it('renders exactly 5 distinct metric blocks', () => {
    render(<ProofStrip />);
    expect(screen.getAllByTestId('proof-strip-token')).toHaveLength(5);
  });

  it('each block stacks a metallic-gradient value above a muted icon+label', () => {
    const { container } = render(<ProofStrip />);
    const blocks = container.querySelectorAll<HTMLDivElement>('[data-testid="proof-strip-token"]');
    for (const block of blocks) {
      expect(block.className).toMatch(/flex-col/);
      const value = block.querySelector('[data-testid="proof-strip-value"]') as HTMLElement;
      const label = block.querySelector('[data-testid="proof-strip-label"]') as HTMLElement;
      // Value: metallic gradient + bold + tabular-nums + larger text
      expect(value.className).toMatch(/bg-gradient-to-br/);
      expect(value.className).toMatch(/from-white/);
      expect(value.className).toMatch(/to-slate-400/);
      expect(value.className).toMatch(/bg-clip-text/);
      expect(value.className).toMatch(/text-transparent/);
      expect(value.className).toMatch(/font-extrabold|font-bold/);
      expect(value.className).toMatch(/text-xl|text-2xl/);
      // Label: muted slate + uppercase + widest tracking + flex (for icon)
      expect(label.className).toMatch(/text-slate-400|text-slate-500/);
      expect(label.className).toMatch(/text-xs/);
      expect(label.className).toMatch(/uppercase/);
      expect(label.className).toMatch(/tracking-widest/);
      expect(label.className).toMatch(/flex/);
      // Label contains a Lucide icon (svg with lucide-* class)
      const svg = label.querySelector('svg');
      expect(svg, 'each label has a Lucide icon prefix').not.toBeNull();
      expect((svg as Element).getAttribute('class') ?? '').toMatch(/lucide/);
    }
  });

  it('renders the 5 spec-mandated (value, label) pairs with correct Lucide icons', () => {
    const { container } = render(<ProofStrip />);
    const blocks = Array.from(
      container.querySelectorAll<HTMLDivElement>('[data-testid="proof-strip-token"]'),
    );
    const observed = blocks.map((b) => {
      const value = b.querySelector('[data-testid="proof-strip-value"]')?.textContent;
      const label = b.querySelector('[data-testid="proof-strip-label"]')?.textContent?.trim();
      const iconClass = b.querySelector('[data-testid="proof-strip-label"] svg')?.getAttribute('class') ?? '';
      return { value, label, iconClass };
    });
    expect(observed).toEqual([
      { value: '22',             label: 'Languages',          iconClass: expect.stringContaining('lucide-terminal') },
      { value: S.rulesCount,     label: 'Rules',              iconClass: expect.stringContaining('lucide-shield-check') },
      { value: '22 DFA + 5 SSA', label: 'Engines',            iconClass: expect.stringContaining('lucide-cpu') },
      { value: '94.82%',         label: 'Precision',          iconClass: expect.stringContaining('lucide-target') },
      { value: '1,500+',         label: 'Validated OSS Repos', iconClass: expect.stringContaining('lucide-circle-check') },
    ]);
  });

  it('row container has a top border + faint radial-gradient backdrop', () => {
    const { container } = render(<ProofStrip />);
    const root = container.querySelector('section[aria-label="MetricGuard proof metrics"]');
    expect(root).not.toBeNull();
    expect(root!.className).toMatch(/border-t/);
    expect(root!.className).toMatch(/border-white\/5|border-white\/10|border-slate/);
    // Radial gradient grounding (`from-slate-900/50 to-transparent` with a
    // `bg-[radial-gradient(...)]` wrapper).
    expect(root!.className).toMatch(/bg-\[radial-gradient/);
    expect(root!.className).toMatch(/from-slate-900\/50/);
  });

  it('items separated by vertical dividers on desktop (md:divide-x divide-white/10)', () => {
    const { container } = render(<ProofStrip />);
    const grid = container.querySelector('section[aria-label="MetricGuard proof metrics"] > div');
    expect(grid).not.toBeNull();
    expect(grid!.className).toMatch(/md:divide-x/);
    expect(grid!.className).toMatch(/divide-white\/10/);
  });

  it('no inline "·" middle-dot separators are rendered (replaced by stacked-block layout)', () => {
    render(<ProofStrip />);
    expect(screen.queryAllByTestId('proof-strip-sep')).toHaveLength(0);
  });

  it('is RSC-safe — no client-side hooks, server-renders the 5 values', async () => {
    const { renderToString } = await import('react-dom/server');
    const { ProofStrip } = await import('@/components/landing/proof-strip');
    const html = renderToString(<ProofStrip />);
    expect(html).toContain('94.82%');
    expect(html).toContain('Precision');
    expect(html).toContain('Languages');
    expect(html).toContain('Validated OSS Repos');
  });
});
