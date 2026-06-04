import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { DocsHero } from '@/components/docs/docs-hero';

// Stub matchMedia/observers in case child components touch them.
if (typeof globalThis.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

function renderHero() {
  return render(
    <DocsHero
      version="v1.0.0"
      lastUpdated={new Date('2026-06-01T00:00:00Z').toISOString()}
      onOpenSearch={vi.fn()}
    />,
  );
}

describe('DocsHero — Bold-Editorial typography parity (Task 5.12 / GAP 6)', () => {
  it('h1 className conveys display weight + size ≥56px (text-6xl or arbitrary [Npx])', () => {
    renderHero();
    const h1 = screen.getByRole('heading', { level: 1 });
    const cls = h1.className;
    // Either Tailwind text-6xl (60px) or arbitrary text-[Npx] with N ≥ 56
    expect(cls).toMatch(/\btext-6xl\b|\btext-\[(?:5[6-9]|[6-9]\d|\d{3,})px\]/);
    expect(cls).toMatch(/\bfont-(black|extrabold)\b/);
  });

  it('h1 uses tight tracking + tight leading for editorial display style', () => {
    renderHero();
    const h1 = screen.getByRole('heading', { level: 1 });
    const cls = h1.className;
    expect(cls).toMatch(/\btracking-tight\b/);
    expect(cls).toMatch(/\bleading-(none|tight)\b/);
  });

  it('lede uses var(--mg-fg) (or text-foreground) — not muted-foreground', () => {
    renderHero();
    const lede = screen.getByTestId('docs-hero-lede');
    const cls = lede.className;
    expect(cls).toMatch(/text-\[var\(--mg-fg\)\]|text-foreground/);
    expect(cls).not.toMatch(/text-muted-foreground|text-\[var\(--mg-muted\)\]/);
  });

  it('renders mono-uppercase eyebrow tinted with --mg-danger (the page accent)', () => {
    const { container } = renderHero();
    const eyebrow = container.querySelector('[data-testid="docs-hero-eyebrow"]');
    expect(eyebrow).not.toBeNull();
    const cls = (eyebrow as HTMLElement).className;
    expect(cls).toMatch(/font-mono/);
    expect(cls).toMatch(/text-\[var\(--mg-danger\)\]/);
    expect(cls).toMatch(/tracking-(wider|widest)/);
  });
});
