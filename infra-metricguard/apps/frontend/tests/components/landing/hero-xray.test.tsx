import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { HeroXray } from '@/components/landing/hero-xray.client';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/',
}));

if (typeof globalThis.PointerEvent === 'undefined') {
  class PE extends MouseEvent {
    pointerId: number;
    pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
      this.pointerType = init.pointerType ?? 'mouse';
    }
  }
  (globalThis as unknown as { PointerEvent: typeof PE }).PointerEvent = PE;
}
if (typeof Element.prototype.hasPointerCapture === 'undefined') {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => undefined;
}
if (typeof Element.prototype.releasePointerCapture === 'undefined') {
  Element.prototype.releasePointerCapture = () => undefined;
}
if (typeof Element.prototype.scrollIntoView === 'undefined') {
  Element.prototype.scrollIntoView = () => undefined;
}

describe('HeroXray', () => {
  // selectLang() persists the chosen tab to the URL (?lang=…) so the proof is
  // shareable and reload-safe, and hero-xray.client.tsx:83-87 reads that param
  // back on mount. jsdom keeps one Location for the whole file, so without
  // this reset a tab click in one test leaks into every later render: after
  // the "keeps a secondary language visibly selected" test clicks TypeScript,
  // every subsequent `render(<HeroXray />)` mounted the TypeScript/OTel sample
  // instead of the Go default, which is what made the two overlay tests red.
  beforeEach(() => {
    history.replaceState(null, '', '/');
  });

  it('renders six primary tabs and all 16 remaining languages once in More languages', () => {
    render(<HeroXray />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(6);
    expect(screen.getByRole('tab', { name: /^Go$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Python$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^TypeScript$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Java$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^C#$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Rust$/ })).toBeInTheDocument();

    const more = screen.getByRole('combobox', { name: 'More languages' });
    expect(more).toHaveTextContent('More languages');
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false });
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(16);
    expect(options.map((option) => option.getAttribute('data-lang'))).toEqual([
      'js', 'rb', 'php', 'cpp', 'scala', 'swift', 'dart', 'ex',
      'lua', 'kt', 'groovy', 'hcl', 'sh', 'sql', 'json', 'yaml',
    ]);
    const allValues = [
      ...tabs.map((tab) => tab.getAttribute('data-lang')),
      ...options.map((option) => option.getAttribute('data-lang')),
    ];
    expect(new Set(allValues).size).toBe(22);
  });

  it('Go is the default active tab', () => {
    render(<HeroXray />);
    expect(screen.getByRole('tab', { name: /^Go$/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/startCheckoutSpan/)).toBeInTheDocument();
    expect(screen.getByText(/ResourceName\(rawPath\)/)).toBeInTheDocument();
  });

  it('restores the language from ?lang on mount and keeps each sample self-consistent', () => {
    history.replaceState(null, '', '/?lang=ts');
    render(<HeroXray />);

    expect(screen.getByRole('tab', { name: /^TypeScript$/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // The overlay content must follow the selected tab, not the Go default.
    fireEvent.click(screen.getByTestId('xray-why-risky-toggle'));
    expect(screen.getByTestId('xray-why-risky-body').textContent).toMatch(
      /OTel counter attributes/,
    );
  });

  it('clicking Python swaps the visible code surface', () => {
    render(<HeroXray />);
    const codeScroller = screen.getByTestId('xray-code');
    codeScroller.scrollLeft = 48;
    fireEvent.click(screen.getByRole('tab', { name: /^Python$/ }));
    expect(screen.getByRole('tab', { name: /^Python$/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/applicationinsights/)).toBeInTheDocument();
    expect(codeScroller.scrollLeft).toBe(0);

    const highlight = screen.getByTestId('xray-highlight-line');
    expect(highlight).toHaveClass('lg:w-max', 'lg:min-w-full');
    expect(highlight.querySelector('code')).toHaveTextContent(
      'client.track_metric("checkout.probe", 1, properties=props)',
    );
  });

  it('primary arrows, Home, and End wrap six tabs and move actual focus', () => {
    render(<HeroXray />);
    const goTab = screen.getByRole('tab', { name: /^Go$/ });
    goTab.focus();
    fireEvent.keyDown(goTab, { key: 'ArrowRight' });
    const pythonTab = screen.getByRole('tab', { name: /^Python$/ });
    expect(pythonTab).toHaveAttribute('aria-selected', 'true');
    expect(pythonTab).toHaveFocus();

    fireEvent.keyDown(pythonTab, { key: 'End' });
    const rustTab = screen.getByRole('tab', { name: /^Rust$/ });
    expect(rustTab).toHaveAttribute('aria-selected', 'true');
    expect(rustTab).toHaveFocus();

    fireEvent.keyDown(rustTab, { key: 'ArrowRight' });
    expect(goTab).toHaveAttribute('aria-selected', 'true');
    expect(goTab).toHaveFocus();

    fireEvent.keyDown(goTab, { key: 'ArrowLeft' });
    expect(rustTab).toHaveAttribute('aria-selected', 'true');
    expect(rustTab).toHaveFocus();

    fireEvent.keyDown(rustTab, { key: 'Home' });
    expect(goTab).toHaveAttribute('aria-selected', 'true');
    expect(goTab).toHaveFocus();
  });

  it('keeps a secondary language visibly selected with a Go tab-stop fallback', () => {
    render(<HeroXray initialLang="lua" />);
    const more = screen.getByRole('combobox', { name: 'More languages' });
    expect(more).toHaveAttribute('data-secondary-active', 'true');
    expect(more).toHaveTextContent('Lua');
    expect(more).toHaveClass('border-sky-300/60', 'bg-sky-400/[0.09]', 'text-sky-100');
    expect(more).not.toHaveClass('shadow-[0_0_0_1px_rgba(125,211,252,0.22),0_0_22px_rgba(56,189,248,0.16)]');
    expect(screen.getByText(/ngx\.var\.upstream_addr/)).toBeInTheDocument();
    for (const tab of screen.getAllByRole('tab')) {
      expect(tab).toHaveAttribute('aria-selected', 'false');
    }
    expect(screen.getByRole('tab', { name: /^Go$/ })).toHaveAttribute('tabindex', '0');

    fireEvent.click(screen.getByRole('tab', { name: /^TypeScript$/ }));
    expect(more).toHaveTextContent('More languages');
    expect(more).toHaveAttribute('data-secondary-active', 'false');
    expect(screen.getByRole('tab', { name: /^TypeScript$/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('renders the annotation card and keeps the desktop outcome hidden before reveal', () => {
    render(<HeroXray />);
    expect(screen.getByLabelText(/Finding annotation/i)).toBeInTheDocument();
    const desktopOutcome = screen.getByTestId('xray-desktop-outcome');
    expect(desktopOutcome).toHaveTextContent('CRITICAL · UNBOUNDED');
    expect(desktopOutcome).toHaveClass('hidden', 'lg:block');
    expect(getComputedStyle(desktopOutcome).visibility).toBe('hidden');
    expect(getComputedStyle(desktopOutcome).opacity).toBe('0');
    expect(screen.queryByTestId('xray-rail-proof')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Severity distribution/i)).not.toBeInTheDocument();
    expect(document.querySelector('[data-severity]')).toBeNull();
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
    expect(overlay).toHaveAttribute('id', 'xray-overlay-why');
    expect(screen.getByTestId('xray-why-risky-toggle')).toHaveAttribute(
      'aria-controls',
      'xray-overlay-why',
    );
    expect(screen.getByTestId('xray-why-risky-toggle')).toHaveAttribute('aria-expanded', 'true');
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
    expect(overlay).toHaveAttribute('id', 'xray-overlay-fix');
    expect(screen.getByTestId('xray-remediation-toggle')).toHaveAttribute(
      'aria-controls',
      'xray-overlay-fix',
    );
    expect(screen.getByTestId('xray-remediation-toggle')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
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
