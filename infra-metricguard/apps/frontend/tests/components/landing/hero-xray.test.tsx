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

  it('INFO count renders as full 178, not 17% truncation', () => {
    render(<HeroXray />);
    const info = screen.getByText('INFO').closest('li');
    expect(info?.textContent).toMatch(/178/);
    expect(info?.textContent).not.toMatch(/17%/);
  });

  it('code <pre> has a right-edge mask + responsive mobile font (Gap 12)', () => {
    const { container } = render(<HeroXray />);
    const pre = container.querySelector('pre');
    expect(pre).not.toBeNull();
    // Smaller base font on mobile that scales up on md+
    expect(pre!.className).toMatch(/text-\[11px\]/);
    expect(pre!.className).toMatch(/md:text-\[13px\]/);
    // Fade-right mask
    const style = pre!.getAttribute('style') ?? '';
    expect(style).toMatch(/mask-image|maskImage/i);
  });
});
