import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroXRay } from '@/components/hero/hero-x-ray.client';

vi.mock('gsap', () => {
  const matchMediaCalls: Array<{ query: string; ranFor: string[] }> = [];
  const revertCalls: string[] = [];
  const mm = {
    add(query: string, cb: () => void) {
      const matched = (globalThis as any).__mqMatches?.[query] ?? true;
      const entry = { query, ranFor: [] as string[] };
      matchMediaCalls.push(entry);
      if (matched) { entry.ranFor.push('ran'); cb(); }
      return mm;
    },
    revert() { revertCalls.push('revert'); },
  };
  return {
    default: {
      matchMedia: () => mm,
      to: vi.fn(),
      timeline: vi.fn(() => ({ to: vi.fn().mockReturnThis(), repeat: vi.fn().mockReturnThis(), fromTo: vi.fn().mockReturnThis(), kill: vi.fn() })),
      __test: { matchMediaCalls, revertCalls },
    },
  };
});

import gsap from 'gsap';

function setMq(query: string, matches: boolean) {
  (globalThis as any).__mqMatches = { ...((globalThis as any).__mqMatches ?? {}), [query]: matches };
}

describe('<HeroXRay />', () => {
  beforeEach(() => {
    (gsap as any).__test.matchMediaCalls.length = 0;
    (gsap as any).__test.revertCalls.length = 0;
  });
  afterEach(() => { cleanup(); (globalThis as any).__mqMatches = {}; });

  it('renders an x-ray panel root with role=img and an aria-label', () => {
    render(<HeroXRay />);
    const panel = screen.getByTestId('hero-x-ray-panel');
    expect(panel).toHaveAttribute('role', 'img');
    expect(panel).toHaveAttribute('aria-label');
  });

  it('registers a gsap.matchMedia query gated on prefers-reduced-motion: no-preference', () => {
    setMq('(prefers-reduced-motion: no-preference)', true);
    render(<HeroXRay />);
    const calls = (gsap as any).__test.matchMediaCalls;
    expect(calls.length).toBe(1);
    expect(calls[0].query).toBe('(prefers-reduced-motion: no-preference)');
    expect(calls[0].ranFor).toContain('ran');
  });

  it('does NOT run the scanline callback when the user prefers reduced motion', () => {
    setMq('(prefers-reduced-motion: no-preference)', false);
    render(<HeroXRay />);
    const calls = (gsap as any).__test.matchMediaCalls;
    expect(calls.length).toBe(1);
    expect(calls[0].ranFor).not.toContain('ran');
  });

  it('calls matchMedia.revert() on unmount to tear down the timeline', () => {
    setMq('(prefers-reduced-motion: no-preference)', true);
    const { unmount } = render(<HeroXRay />);
    unmount();
    expect((gsap as any).__test.revertCalls).toEqual(['revert']);
  });
});
