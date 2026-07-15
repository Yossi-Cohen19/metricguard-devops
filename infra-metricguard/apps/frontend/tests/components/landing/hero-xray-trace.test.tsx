import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/',
}));
vi.mock('motion/react', async () => {
  const actual = await vi.importActual<typeof import('motion/react')>('motion/react');
  return { ...actual, useReducedMotion: () => false };
});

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

class ImmediateIO {
  callback: IntersectionObserverCallback;
  constructor(cb: IntersectionObserverCallback) { this.callback = cb; }
  observe(target: Element) {
    this.callback(
      [{ isIntersecting: true, target } as unknown as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
}

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', ImmediateIO as unknown as typeof IntersectionObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

import { HeroXray } from '@/components/landing/hero-xray.client';

describe('HeroXray — trace sequence wiring', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('keeps all 22 languages reachable through six primary tabs and 16 secondary options', () => {
    render(<HeroXray />);
    expect(screen.getAllByRole('tab')).toHaveLength(6);
    fireEvent.pointerDown(screen.getByRole('combobox', { name: 'More languages' }), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getAllByRole('option')).toHaveLength(16);
  });

  it('source-line carries data-trace-state="pulse_source" after the idle delay', () => {
    render(<HeroXray />);
    act(() => { vi.advanceTimersByTime(200); });
    const sourceLine = document.querySelector('[data-trace-line="source"]') as HTMLElement;
    expect(sourceLine).toBeTruthy();
    expect(sourceLine.getAttribute('data-trace-state')).toBe('pulse_source');
    expect(screen.getByTestId('xray-annotation-scroll')).toHaveAttribute('data-revealed', 'true');
    expect(screen.getByTestId('xray-annotation-outcome')).toHaveAttribute(
      'data-revealed',
      'false',
    );
    expect(screen.getByTestId('xray-annotation-impact')).toHaveAttribute(
      'data-revealed',
      'false',
    );
    const desktopOutcome = screen.getByTestId('xray-desktop-outcome');
    expect(getComputedStyle(desktopOutcome).visibility).toBe('hidden');
    expect(getComputedStyle(desktopOutcome).opacity).toBe('0');
  });

  it('does not render the removed red trace connector during pulse phases', () => {
    render(<HeroXray />);
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.queryByTestId('xray-trace-connector')).toBeNull();
  });

  it('cost-basis field stays stable during pulse phases', () => {
    render(<HeroXray />);
    act(() => { vi.advanceTimersByTime(100); });
    const cost = screen.getByTestId('hero-xray-cost');
    expect(cost.textContent).toBe('Datadog APM');
  });

  it('phase reaches cost_counted after the full trace sequence settles', () => {
    // We pin "phase reached cost_counted" via the source-line's data-trace-state
    // attribute — NOT the cost-basis text, which is intentionally stable.
    render(<HeroXray />);
    act(() => { vi.advanceTimersByTime(3200); });
    const sourceLine = document.querySelector('[data-trace-line="source"]') as HTMLElement;
    expect(sourceLine?.getAttribute('data-trace-state')).toBe('cost_counted');
    expect(screen.getByTestId('xray-annotation-outcome')).toHaveAttribute(
      'data-revealed',
      'true',
    );
    expect(screen.getByTestId('xray-annotation-impact')).toHaveAttribute(
      'data-revealed',
      'true',
    );
    const desktopOutcome = screen.getByTestId('xray-desktop-outcome');
    expect(desktopOutcome).toHaveAttribute('data-revealed', 'true');
    expect(getComputedStyle(desktopOutcome).visibility).toBe('visible');
    expect(getComputedStyle(desktopOutcome).opacity).toBe('1');
  });

  it('CRITICAL badge carries data-trace-state attribute that follows phase', () => {
    render(<HeroXray />);
    act(() => { vi.advanceTimersByTime(180 + 800 + 800 + 900 + 10); });
    const critical = screen.getByTestId('hero-xray-critical-badge');
    expect(critical.getAttribute('data-trace-state')).toBe('critical_lit');
    expect(screen.getByTestId('xray-annotation-outcome')).toHaveAttribute(
      'data-revealed',
      'true',
    );
    expect(screen.getByTestId('xray-annotation-impact')).toHaveAttribute(
      'data-revealed',
      'false',
    );
    const desktopOutcome = screen.getByTestId('xray-desktop-outcome');
    expect(desktopOutcome).toHaveAttribute('data-trace-state', 'critical_lit');
    expect(getComputedStyle(desktopOutcome).visibility).toBe('visible');
    expect(getComputedStyle(desktopOutcome).opacity).toBe('1');
  });

  it('source hop has data-trace-active="true" during pulse_source', () => {
    render(<HeroXray />);
    fireEvent.click(screen.getByRole('tab', { name: /^TypeScript$/ }));
    act(() => { vi.advanceTimersByTime(200); });
    const sourceHop = screen.getByTestId('hero-xray-hop-source');
    expect(sourceHop.getAttribute('data-trace-active')).toBe('true');
    const paramHop = screen.getByTestId('hero-xray-hop-param');
    expect(paramHop.getAttribute('data-trace-active')).toBe('false');
  });

  it('param hop has data-trace-active="true" during pulse_param', () => {
    render(<HeroXray />);
    fireEvent.click(screen.getByRole('tab', { name: /^TypeScript$/ }));
    act(() => { vi.advanceTimersByTime(180 + 800 + 10); });
    const paramHop = screen.getByTestId('hero-xray-hop-param');
    expect(paramHop.getAttribute('data-trace-active')).toBe('true');
  });

  it('sink hop has data-trace-active="true" during pulse_sink', () => {
    render(<HeroXray />);
    act(() => { vi.advanceTimersByTime(180 + 800 + 800 + 10); });
    const sinkHop = screen.getByTestId('hero-xray-hop-sink');
    expect(sinkHop.getAttribute('data-trace-active')).toBe('true');
  });
});
