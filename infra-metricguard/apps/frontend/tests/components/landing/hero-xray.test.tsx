import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { HeroXray } from '@/components/landing/hero-xray.client';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/',
}));

describe('HeroXray', () => {
  it('renders all 22 language tabs', () => {
    render(<HeroXray />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(22);
    expect(screen.getByRole('tab', { name: /^Go$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Python$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^TypeScript$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Java$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^C#$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Rust$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Lua$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^YAML$/ })).toBeInTheDocument();
  });

  it('Go is the default active tab', () => {
    render(<HeroXray />);
    expect(screen.getByRole('tab', { name: /^Go$/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/startCheckoutSpan/)).toBeInTheDocument();
    expect(screen.getByText(/ResourceName\(rawPath\)/)).toBeInTheDocument();
  });

  it('clicking Python swaps the visible code surface', () => {
    render(<HeroXray />);
    fireEvent.click(screen.getByRole('tab', { name: /^Python$/ }));
    expect(screen.getByRole('tab', { name: /^Python$/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/applicationinsights/)).toBeInTheDocument();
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

  it('severity-strip items have flex-shrink-0 so the Go filename never clips the INFO count (Gap 11)', () => {
    const { container } = render(<HeroXray />);
    const strip = container.querySelector('[aria-label="Severity distribution"]');
    expect(strip).not.toBeNull();
    const items = Array.from(strip!.querySelectorAll('li'));
    expect(items.length).toBeGreaterThanOrEqual(5);
    for (const li of items) {
      expect(li.className).toMatch(/(shrink-0|flex-shrink-0)/);
    }
  });

  it('severity strip represents the 22 approved critical examples', () => {
    render(<HeroXray />);
    const strip = screen.getByLabelText(/Severity distribution/i);
    const critical = strip.querySelector('[data-severity="CRITICAL"]');
    expect(critical?.textContent).toMatch(/22/);
    const info = strip.querySelector('[data-severity="INFO"]');
    expect(info?.textContent).toMatch(/0/);
    expect(info?.textContent).not.toMatch(/17%/);
  });

  it('code <pre> has responsive mobile font sizing (Gap 12)', () => {
    const { container } = render(<HeroXray />);
    const pre = container.querySelector('pre');
    expect(pre).not.toBeNull();
    // Smaller base font on mobile that scales up on md+
    expect(pre!.className).toMatch(/text-\[10px\]/);
    expect(pre!.className).toMatch(/md:text-\[11\.5px\]/);
    // NOTE: the right-edge mask-image was removed when the code/annotation
    // layout was split into a real 2-col grid (no more annotation overlap
    // → no more need to fade the right edge).
  });

  it('eyebrow renders as a glassmorphism pill with MousePointerClick icon', () => {
    const { container } = render(<HeroXray />);
    const pill = container.querySelector('[data-testid="hero-xray-eyebrow"]');
    expect(pill).not.toBeNull();
    expect(pill!.className).toMatch(/rounded-full/);
    expect(pill!.className).toMatch(/border/);
    expect(pill!.className).toMatch(/backdrop-blur/);
    // Lucide MousePointerClick renders an inline <svg class="lucide-mouse-pointer-click">
    expect(pill!.querySelector('svg.lucide-mouse-pointer-click')).not.toBeNull();
    // Strict copy
    expect(pill!.textContent).toMatch(/Pick a language\. Trace the label before it becomes a bill\./);
  });

  it('highlighted line uses bright red text (text-red-300 + font-semibold)', () => {
    const { container } = render(<HeroXray />);
    const hilite = container.querySelector('[data-testid="xray-highlight-line"] code');
    expect(hilite).not.toBeNull();
    expect(hilite!.className).toMatch(/text-red-300/);
    expect(hilite!.className).toMatch(/font-semibold/);
  });

  it('clicking the "Why is this risky?" toggle opens the overlay with the full body', () => {
    const { container } = render(<HeroXray />);
    expect(container.querySelector('[data-testid="xray-overlay-why"]')).toBeNull();
    fireEvent.click(screen.getByTestId('xray-why-risky-toggle'));
    const overlay = container.querySelector('[data-testid="xray-overlay-why"]');
    expect(overlay).not.toBeNull();
    // Body text matches the enterprise whyRisky for `go` (default tab)
    const body = container.querySelector('[data-testid="xray-why-risky-body"]');
    expect(body).not.toBeNull();
    expect(body!.textContent).toMatch(/Datadog resource name/);
    expect(body!.textContent).toMatch(/raw request URI/);
    // Close button works
    fireEvent.click(screen.getByRole('button', { name: /^Close$/i }));
    expect(container.querySelector('[data-testid="xray-overlay-why"]')).toBeNull();
  });

  it('clicking the Remediation toggle opens the +/- diff overlay', () => {
    const { container } = render(<HeroXray />);
    expect(container.querySelector('[data-testid="xray-overlay-fix"]')).toBeNull();
    fireEvent.click(screen.getByTestId('xray-remediation-toggle'));
    const overlay = container.querySelector('[data-testid="xray-overlay-fix"]');
    expect(overlay).not.toBeNull();
    const body = container.querySelector('[data-testid="xray-remediation-body"]');
    expect(body).not.toBeNull();
    // -/+ diff for `go` swaps the raw path resource name for a bounded route.
    expect(body!.textContent).toMatch(/ResourceName\(rawPath\)/);
    expect(body!.textContent).toMatch(/POST \/checkout/);
    expect(overlay!.textContent).toMatch(/Cost basis · Datadog APM · full URL path/);
  });

  it('switching tabs closes any open overlay', () => {
    const { container } = render(<HeroXray />);
    fireEvent.click(screen.getByTestId('xray-remediation-toggle'));
    expect(container.querySelector('[data-testid="xray-overlay-fix"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /^Python$/ }));
    expect(container.querySelector('[data-testid="xray-overlay-fix"]')).toBeNull();
  });
});
