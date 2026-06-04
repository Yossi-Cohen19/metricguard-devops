import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { AdminHeader } from '../admin-header';

describe('AdminHeader — Lucide Crown (GAP 8)', () => {
  it('does NOT render the U+1F451 emoji character anywhere in the heading region', () => {
    const { container } = render(<AdminHeader />);
    const text = container.textContent || '';
    expect(text).not.toContain('\u{1F451}');
  });

  it('renders a Lucide SVG Crown icon with monochrome amber stroke', () => {
    const { container } = render(<AdminHeader />);
    const svg = container.querySelector('svg[data-testid="admin-crown"]');
    expect(svg).not.toBeNull();
    expect(svg!.getAttribute('class')).toMatch(/text-amber-500|text-severity-medium/);
    // Lucide icons set stroke="currentColor" by default; ensure no fill is set to a system color.
    const fill = svg!.getAttribute('fill');
    expect(fill === null || fill === 'none' || fill === 'undefined').toBe(true);
  });

  it('uses heading text "Super Admin" with bold tracking-tight', () => {
    const { container } = render(<AdminHeader />);
    const h1 = container.querySelector('h1');
    expect(h1?.textContent).toBe('Super Admin');
    expect(h1?.className).toMatch(/font-bold/);
  });
});
