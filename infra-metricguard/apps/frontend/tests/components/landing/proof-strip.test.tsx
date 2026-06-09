import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ProofStrip } from '@/components/landing/proof-strip';

describe('ProofStrip — 5-block premium metrics row', () => {
  it('renders exactly 5 distinct metric blocks', () => {
    render(<ProofStrip />);
    expect(screen.getAllByTestId('proof-strip-token')).toHaveLength(5);
  });

  it('each block is a flex-col with prominent value above muted uppercase label', () => {
    const { container } = render(<ProofStrip />);
    const blocks = container.querySelectorAll<HTMLDivElement>('[data-testid="proof-strip-token"]');
    for (const block of blocks) {
      expect(block.className).toMatch(/flex-col/);
      const value = block.children[0] as HTMLElement;
      const label = block.children[1] as HTMLElement;
      // Value: bold + white + larger text
      expect(value.className).toMatch(/font-bold/);
      expect(value.className).toMatch(/text-white/);
      expect(value.className).toMatch(/text-lg|text-xl/);
      // Label: muted slate + small uppercase wide-tracked
      expect(label.className).toMatch(/text-slate-400|text-slate-500/);
      expect(label.className).toMatch(/text-xs/);
      expect(label.className).toMatch(/uppercase/);
      expect(label.className).toMatch(/tracking-wider/);
    }
  });

  it('renders the 5 spec-mandated (value, label) pairs in order', () => {
    const { container } = render(<ProofStrip />);
    const pairs = Array.from(
      container.querySelectorAll<HTMLDivElement>('[data-testid="proof-strip-token"]'),
    ).map((b) => ({
      value: (b.children[0] as HTMLElement).textContent,
      label: (b.children[1] as HTMLElement).textContent,
    }));
    expect(pairs).toEqual([
      { value: '22',                label: 'Languages' },
      { value: '2,063',             label: 'Rules' },
      { value: '22 DFA + 5 SSA',    label: 'Engines' },
      { value: '93.69%',            label: 'Precision' },
      { value: '1,500+',            label: 'OSS Repos Validated' },
    ]);
  });

  it('has a subtle top border + dark hero-bg grounding above the row', () => {
    const { container } = render(<ProofStrip />);
    const root = container.querySelector('[role="complementary"]');
    expect(root).not.toBeNull();
    expect(root!.className).toMatch(/border-t/);
    expect(root!.className).toMatch(/border-white\/5|border-white\/10|border-slate/);
  });

  it('no inline "·" middle-dot separators are rendered (replaced by stacked-block layout)', () => {
    render(<ProofStrip />);
    expect(screen.queryAllByTestId('proof-strip-sep')).toHaveLength(0);
  });

  it('is RSC-safe — no client-side hooks, server-renders the 5 values', async () => {
    const { renderToString } = await import('react-dom/server');
    const { ProofStrip } = await import('@/components/landing/proof-strip');
    const html = renderToString(<ProofStrip />);
    expect(html).toContain('93.69%');
    expect(html).toContain('Precision');
    expect(html).toContain('Languages');
    expect(html).toContain('OSS Repos Validated');
  });
});
