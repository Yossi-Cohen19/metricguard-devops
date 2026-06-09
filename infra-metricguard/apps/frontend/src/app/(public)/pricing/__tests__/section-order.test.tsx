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
    // 2026-06-09 — section H2s retitled. Matrix: "What does each tier unlock"
    // → "What changes when you move from credits to Enterprise?". Build vs
    // Buy: "Build vs Buy" → "Why not build this in-house?".
    expect(indexOf('pricing')).toBe(0);
    expect(indexOf('plans')).toBeGreaterThan(indexOf('pricing'));
    expect(indexOf('what changes when you move from credits to enterprise')).toBeGreaterThan(indexOf('plans'));
    expect(indexOf('buy in bulk')).toBeGreaterThan(indexOf('what changes when you move from credits to enterprise'));
    expect(indexOf('metricguard at a glance')).toBeGreaterThan(indexOf('buy in bulk'));
    expect(indexOf('why not build this in-house')).toBeGreaterThan(indexOf('metricguard at a glance'));
    expect(indexOf('estimate your monthly cardinality risk')).toBeGreaterThan(indexOf('why not build this in-house'));
    expect(indexOf('pricing questions')).toBeGreaterThan(indexOf('estimate your monthly cardinality risk'));
  });
});
