import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import PricingPage from '../page';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

describe('Pricing hero — editorial whitespace + eyebrow (Spec §5.1 row 1 + §5.2)', () => {
  it('renders the "Two paid paths. Same scanner." eyebrow above the H1 (2026-06-09 rewrite)', () => {
    render(<PricingPage />);
    const eyebrow = screen.getByText(/two paid paths\.?\s+same scanner\.?/i);
    expect(eyebrow).toBeInTheDocument();
    // Eyebrow uses uppercase + widest tracking + muted color per Spec 1 brand kit
    expect(eyebrow.className).toMatch(/uppercase/);
    expect(eyebrow.className).toMatch(/tracking-/);
  });

  it('page wrapper carries the editorial top padding class (pt-16 / md:pt-24)', () => {
    const { container } = render(<PricingPage />);
    // 2026-06-29 b9d127a99 changed page.tsx from <main> to <div> because
    // the public route layout owns the semantic <main> wrapper.
    const pageWrapper = container.firstElementChild;
    expect(pageWrapper?.className ?? '').toMatch(/pt-16|pt-24/);
  });

  it('header carries the generous bottom margin (mb-20 / md:mb-32)', () => {
    const { container } = render(<PricingPage />);
    const header = container.querySelector('header');
    expect(header?.className ?? '').toMatch(/mb-20|mb-32/);
  });
});
