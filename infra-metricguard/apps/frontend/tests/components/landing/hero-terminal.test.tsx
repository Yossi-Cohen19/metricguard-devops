import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroTerminal } from '@/components/landing/hero-terminal';

beforeEach(() => {
  vi.useFakeTimers();
  // jsdom has no IntersectionObserver — force the auto-play path.
  (globalThis as Record<string, unknown>).IntersectionObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
afterEach(() => {
  vi.useRealTimers();
});

describe('<HeroTerminal /> (Gap 2 — must actually animate)', () => {
  it('renders the first command line within 600ms of mount, even without IO firing', () => {
    render(<HeroTerminal />);
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.getByText(/\$ metricguard scan \./)).toBeInTheDocument();
  });

  it('renders the scan-complete summary header after advancing ~10s', () => {
    render(<HeroTerminal />);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByText(/Total findings/)).toBeInTheDocument();
  });

  it('terminal body has min-height so the chrome is never alone on the page', () => {
    const { container } = render(<HeroTerminal />);
    const body = container.querySelector('[data-testid="hero-terminal-body"]');
    expect(body).not.toBeNull();
    expect(body!.className).toMatch(/min-h-\[\d+px\]/);
  });
});
