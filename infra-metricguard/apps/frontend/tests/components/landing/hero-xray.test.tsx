import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { HeroXray } from '@/components/landing/hero-xray.client';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/',
}));

describe('HeroXray', () => {
  it('renders the 4 language tabs', () => {
    render(<HeroXray />);
    expect(screen.getByRole('tab', { name: /^Go$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Python$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^TypeScript$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Java$/ })).toBeInTheDocument();
  });

  it('Go is the default active tab', () => {
    render(<HeroXray />);
    expect(screen.getByRole('tab', { name: /^Go$/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/RecordHTTPRequest/)).toBeInTheDocument();
  });

  it('clicking Python swaps the visible code surface', () => {
    render(<HeroXray />);
    fireEvent.click(screen.getByRole('tab', { name: /^Python$/ }));
    expect(screen.getByRole('tab', { name: /^Python$/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/prometheus_client/)).toBeInTheDocument();
  });

  it('ArrowRight from Go selects Python (keyboard navigation)', () => {
    render(<HeroXray />);
    const goTab = screen.getByRole('tab', { name: /^Go$/ });
    goTab.focus();
    fireEvent.keyDown(goTab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: /^Python$/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('renders the annotation card and severity strip', () => {
    render(<HeroXray />);
    expect(screen.getByLabelText(/Finding annotation/i)).toBeInTheDocument();
    // CRITICAL appears in both the annotation badge and the severity strip — verify both.
    const criticals = screen.getAllByText(/CRITICAL/);
    expect(criticals.length).toBeGreaterThanOrEqual(2);
    expect(screen.getByLabelText(/Severity distribution/i)).toBeInTheDocument();
  });

  it('renders the Try with your code CTA', () => {
    render(<HeroXray />);
    const cta = screen.getByRole('link', { name: /Try with your code/i });
    expect(cta).toHaveAttribute('href', expect.stringContaining('/sign-up'));
    expect(cta).toHaveAttribute('href', expect.stringContaining('utm_source=hero_xray'));
  });

  it('renders a static scanlines overlay on the code panel (Gap 10 — no motion budget cost)', () => {
    const { container } = render(<HeroXray />);
    const overlay = container.querySelector('[data-testid="hero-xray-scanlines"]');
    expect(overlay).not.toBeNull();
    expect((overlay as HTMLElement).getAttribute('aria-hidden')).toBe('true');
    // Pure CSS, no animation classes
    expect((overlay as HTMLElement).className).not.toMatch(/animate-/);
  });
});
