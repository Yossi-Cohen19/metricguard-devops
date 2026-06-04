import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import LandingPage from '@/app/(public)/page';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/',
}));

beforeAll(() => {
  // jsdom doesn't implement matchMedia — stub it so HeroDollarGlow's useEffect doesn't throw
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }
  // jsdom doesn't implement IntersectionObserver — stub it so HeroXray's useEffect doesn't throw
  if (typeof globalThis.IntersectionObserver === 'undefined') {
    // @ts-expect-error — minimal polyfill for jsdom
    globalThis.IntersectionObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

describe('LandingPage hero integration', () => {
  it('renders the new H1 wrapping the dollar token via HeroDollarGlow', () => {
    render(<LandingPage />);
    expect(screen.getByRole('heading', { level: 1, name: /\$47,000 monitoring bill/i })).toBeInTheDocument();
    expect(screen.getByTestId('hero-dollar-glow').textContent).toContain('$47,000');
  });

  it('renders the HeroXray 22-tab panel above the fold', () => {
    render(<LandingPage />);
    expect(screen.getByRole('tab', { name: /^Go$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Python$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^TypeScript$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Java$/ })).toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(22);
  });

  it('renders the ProofStrip with all 5 tokens', () => {
    render(<LandingPage />);
    expect(screen.getAllByTestId('proof-strip-token')).toHaveLength(5);
  });

  it('primary CTA Get Started — $50/scan links to /sign-up', () => {
    render(<LandingPage />);
    const cta = screen.getByRole('link', { name: /Get Started — \$50\/scan/i });
    expect(cta).toHaveAttribute('href', '/sign-up');
  });

  it('the legacy hero H1 is removed', () => {
    render(<LandingPage />);
    expect(screen.queryByText(/Stop Metric Cardinality Explosions/i)).not.toBeInTheDocument();
  });
});
