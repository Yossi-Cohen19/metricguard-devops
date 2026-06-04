import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { EmptyState } from '@/components/dashboard/empty-state';

describe('EmptyState mobile-safe snippet + CTA hierarchy', () => {
  it('breaks `metricguard scan` across two lines with a continuation marker so `--license-key` is visible without horizontal scroll', () => {
    render(<EmptyState variant="no-scans" />);
    const pre = screen.getByTestId('empty-state-cli-snippet');
    // Continuation marker `\` on line 2, full --license-key flag present.
    expect(pre.textContent).toContain('--upload \\');
    expect(pre.textContent).toContain('--license-key $MG_LICENSE_KEY');
    // The snippet now uses whitespace-pre-wrap (not overflow-x-auto)
    // so mobile users see all flags without horizontal scrolling.
    expect(pre.className).toMatch(/whitespace-pre-wrap/);
    expect(pre.className).not.toMatch(/overflow-x-auto/);
  });

  it('GitHub Action button has a 1px border + foreground/80 text on mobile (sm:-prefixed ghost stays for ≥640px)', () => {
    render(<EmptyState variant="no-scans" />);
    const gh = screen.getByRole('link', { name: /GitHub Action/i });
    // Mobile baseline: bordered tertiary action; sm:border-0 removes it on ≥640px.
    expect(gh.className).toMatch(/border/);
    expect(gh.className).toMatch(/text-foreground\/80/);
  });
});
