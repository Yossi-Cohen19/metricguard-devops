import { describe, it, expect, vi, beforeAll } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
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
  if (typeof globalThis.PointerEvent === 'undefined') {
    class PointerEventPolyfill extends MouseEvent {
      pointerId: number;
      pointerType: string;

      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
        this.pointerType = init.pointerType ?? 'mouse';
      }
    }
    (globalThis as unknown as { PointerEvent: typeof PointerEventPolyfill }).PointerEvent =
      PointerEventPolyfill;
  }
  if (typeof Element.prototype.hasPointerCapture === 'undefined') {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => undefined;
    Element.prototype.releasePointerCapture = () => undefined;
  }
  if (typeof Element.prototype.scrollIntoView === 'undefined') {
    Element.prototype.scrollIntoView = () => undefined;
  }
});

describe('LandingPage hero integration', () => {
  it('keeps the local-scan and optional-report boundary in strong hero emphasis', () => {
    render(<LandingPage />);
    const strong = Array.from(document.querySelectorAll('strong')).find(
      (node) => node.textContent?.includes('No LLMs in the analysis path'),
    );
    expect(strong).toBeTruthy();
    expect(strong).toHaveTextContent(
      'No LLMs in the analysis path. Scans stay in your environment. Dashboard reports are optional and may include the code snippets that explain each finding.',
    );
    expect(strong?.closest('p')).toHaveTextContent(
      /MetricGuard traces unbounded metric labels from source to sink.*Scan locally from your CLI/,
    );
    expect(
      screen.getByText(/The scanner runs inside your developer machine or CI runner/),
    ).toHaveTextContent(
      'Dashboard uploads are optional and include the report, with the code snippets that explain each finding.',
    );
  });

  it('renders the new H1 — no $47,000 token, no HeroDollarGlow', () => {
    render(<LandingPage />);
    expect(
      screen.getByRole('heading', { level: 1, name: /find the line of code behind your next monitoring bill/i }),
    ).toBeInTheDocument();
    // HeroDollarGlow was removed from the H1 along with the $47,000 token;
    // the component is still imported elsewhere on the site (final CTA band,
    // pricing ROI calculator) but is NOT rendered on the landing hero.
    expect(screen.queryByTestId('hero-dollar-glow')).toBeNull();
    expect(
      screen.queryByRole('heading', { level: 1, name: /\$47,000/ }),
    ).toBeNull();
  });

  it('renders the HeroXray six-primary plus 16-secondary language panel above the fold', () => {
    render(<LandingPage />);
    expect(screen.getByRole('tab', { name: /^Go$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Python$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^TypeScript$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Java$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^C#$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Rust$/ })).toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(6);
    const moreLanguages = screen.getByRole('combobox', { name: 'More languages' });
    expect(moreLanguages).toHaveTextContent('More languages');
    fireEvent.pointerDown(moreLanguages, { button: 0, ctrlKey: false });
    expect(screen.getAllByRole('option')).toHaveLength(16);
    const desktopOutcome = screen.getByTestId('xray-desktop-outcome');
    expect(desktopOutcome).toHaveTextContent('CRITICAL · UNBOUNDED');
    expect(desktopOutcome).toHaveClass('hidden', 'lg:block');
    expect(getComputedStyle(desktopOutcome).visibility).toBe('hidden');
    expect(getComputedStyle(desktopOutcome).opacity).toBe('0');
    expect(screen.queryByLabelText('Severity distribution')).not.toBeInTheDocument();
  });

  // 2026-07-30: the benchmark band is gated off and the engine band lost its
  // measured-precision tile while those figures are withheld pending an
  // approved benchmark artifact, so the engine band renders 4 tokens and the
  // benchmark band renders none.
  it('renders the Engine stat band and no Benchmark band while results are withheld', () => {
    render(<LandingPage />);
    // 2026-06-26 b4dabf5b0 split the old landing ProofStrip into two
    // landing-only bands: EngineStrip for capabilities and BenchmarkStrip for
    // corpus results. ProofStrip remains the pricing/shared trust component.
    expect(screen.getAllByTestId('engine-strip-token')).toHaveLength(4);
    expect(screen.queryAllByTestId('benchmark-strip-token')).toHaveLength(0);
  });

  it('primary CTA is "Get Started" and links to /sign-up — no price CTA, no Talk to Sales', () => {
    render(<LandingPage />);
    // Top-nav also renders a "Get Started" link, so scope to all matches and
    // assert at least one points at /sign-up and none retain old price-CTA copy.
    const getStartedLinks = screen.getAllByRole('link', { name: /^Get Started/i });
    expect(getStartedLinks.length).toBeGreaterThanOrEqual(1);
    const signUpCta = getStartedLinks.find((l) => l.getAttribute('href') === '/sign-up');
    expect(signUpCta).toBeDefined();
    for (const link of getStartedLinks) {
      expect(link.textContent).not.toMatch(/\$\d+\/scan/);
    }
    // Hero Talk-to-Sales CTA removed; sales mailto still lives in the
    // final-cta-band lower on the page so a different test owns that.
    const heroSection = document.querySelector('section');
    const talkToSalesInHero = Array.from(heroSection?.querySelectorAll('a') ?? [])
      .filter((a) => /talk to sales/i.test(a.textContent ?? ''));
    expect(talkToSalesInHero).toHaveLength(0);
  });

  it('renders the secondary copyable install CTA (pip install metricguard)', () => {
    render(<LandingPage />);
    const copyBtn = screen.getByTestId('hero-copyable-install');
    expect(copyBtn).toBeInTheDocument();
    expect(copyBtn.textContent).toMatch(/pip install metricguard/);
  });

  it('the H1 "monitoring bill" tail renders inside a slate→emerald gradient span', () => {
    render(<LandingPage />);
    const grad = screen.getByTestId('hero-h1-gradient');
    expect(grad).toBeInTheDocument();
    expect(grad.textContent).toBe('monitoring bill');
    expect(grad.className).toMatch(/bg-gradient-to-r/);
    expect(grad.className).toMatch(/from-slate-200/);
    expect(grad.className).toMatch(/via-emerald-200/);
    expect(grad.className).toMatch(/to-emerald-400/);
    expect(grad.className).toMatch(/bg-clip-text/);
    expect(grad.className).toMatch(/text-transparent/);
    // The H1 as a whole still reads as a single sentence for accessibility.
    // Testing Library inserts a whitespace at element boundaries when
    // computing accessible names, so the trailing period can be either
    // adjacent or space-separated — tolerate both.
    expect(
      screen.getByRole('heading', { level: 1, name: /Find the line of code behind your next monitoring bill\s*\./i }),
    ).toBeInTheDocument();
  });

  it('the legacy hero H1 is removed', () => {
    render(<LandingPage />);
    expect(screen.queryByText(/Stop Metric Cardinality Explosions/i)).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// M3 Task 2 Commit A — landing stat bands wrapped in <ScrollReveal>
// ---------------------------------------------------------------------------
describe('LandingPage — M3 Task 2 Commit A: stat bands wrapped in ScrollReveal', () => {
  beforeAll(() => {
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
    if (typeof globalThis.IntersectionObserver === 'undefined') {
      // @ts-expect-error — minimal polyfill for jsdom
      globalThis.IntersectionObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
  });

  it('Engine/Benchmark tokens are visible under data-snapshot mode (ScrollReveal short-circuits to plain div, no opacity:0)', () => {
    // Simulate the screenshot-harness snapshot mode that ScrollReveal detects
    // via document.documentElement.dataset.snapshot === "true". In this mode
    // ScrollReveal renders a plain <div> instead of a motion.div, so all
    // children paint at full opacity regardless of IntersectionObserver state.
    // This pins the integration: if <ProofStrip /> is NOT wrapped in
    // <ScrollReveal>, the snapshot mode is irrelevant and this test still
    // passes — but if someone accidentally wraps the ProofStrip in a raw
    // motion.div starting at opacity:0 without the snapshot short-circuit,
    // this test will catch the regression.
    document.documentElement.dataset.snapshot = 'true';
    try {
      const { container } = render(<LandingPage />);
      // 2026-06-26 b4dabf5b0: landing no longer renders ProofStrip here;
      // it renders EngineStrip's 4 tokens (BenchmarkStrip is gated off while
      // its measured figures are withheld).
      const tokens = container.querySelectorAll(
        '[data-testid="engine-strip-token"], [data-testid="benchmark-strip-token"]',
      );
      expect(tokens.length).toBe(4);
      // Under snapshot mode, no ancestor of any stat-band token should have
      // inline opacity:0 (which a bare motion.div would have at initial state).
      for (const token of tokens) {
        let el: HTMLElement | null = token as HTMLElement;
        while (el) {
          const style = (el as HTMLElement).style?.opacity;
          if (style) {
            expect(style).not.toBe('0');
          }
          el = el.parentElement;
        }
      }
    } finally {
      delete document.documentElement.dataset.snapshot;
    }
  });
});
