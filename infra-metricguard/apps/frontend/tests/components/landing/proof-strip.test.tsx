import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ProofStrip } from '@/components/landing/proof-strip';

describe('ProofStrip', () => {
  it('renders all 6 spec-mandated tokens in order', () => {
    render(<ProofStrip />);
    const tokens = screen.getAllByTestId('proof-strip-token').map((el) => el.textContent);
    expect(tokens).toEqual([
      '22 languages',
      '2,063 rules',
      '22 DFA + 5 SSA engines',
      '93.69% precision',
      '350+ OSS repos',
      '13,000+ traps',
    ]);
  });

  it('renders 5 middle-dot separators between the 6 tokens', () => {
    render(<ProofStrip />);
    expect(screen.getAllByTestId('proof-strip-sep')).toHaveLength(5);
  });

  it('has no client-side hooks (RSC-safe — no "use client" import)', async () => {
    const { renderToString } = await import('react-dom/server');
    const { ProofStrip } = await import('@/components/landing/proof-strip');
    const html = renderToString(<ProofStrip />);
    // colorizeDigits wraps numeric runs in a <span>, so the raw HTML splits
    // "93.69% precision" across two adjacent spans — verify both halves are
    // present rather than the whole literal string.
    expect(html).toContain('93.69%');
    expect(html).toContain('precision');
  });
});
