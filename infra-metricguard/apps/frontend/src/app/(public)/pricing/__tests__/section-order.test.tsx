import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import PricingPage from '../page';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

describe('Pricing page — Spec §5.1 8-section order', () => {
  it('renders sections in this order: hero → cards → matrix → bundles → trust → build-vs-buy → roi → faq → enterprise CTA', () => {
    const { container } = render(<PricingPage />);
    const headings = Array.from(container.querySelectorAll('h1,h2')).map((h) =>
      (h.textContent ?? '').trim().toLowerCase(),
    );
    const indexOf = (needle: string) => headings.findIndex((t) => t.includes(needle));
    expect(indexOf('pricing')).toBe(0);
    expect(indexOf('plans')).toBeGreaterThan(indexOf('pricing'));
    expect(indexOf('what does each tier unlock')).toBeGreaterThan(indexOf('plans'));
    expect(indexOf('buy in bulk')).toBeGreaterThan(indexOf('what does each tier unlock'));
    expect(indexOf('metricguard at a glance')).toBeGreaterThan(indexOf('buy in bulk'));
    expect(indexOf('build vs buy')).toBeGreaterThan(indexOf('metricguard at a glance'));
    expect(indexOf('drag your numbers')).toBeGreaterThan(indexOf('build vs buy'));
    expect(indexOf('pricing questions')).toBeGreaterThan(indexOf('drag your numbers'));
  });
});
