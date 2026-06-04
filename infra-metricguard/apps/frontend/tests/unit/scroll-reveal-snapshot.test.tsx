import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ScrollReveal } from '@/components/landing/scroll-reveal';

// Phase 3 / Plan 4 / Carry-over C-8 — Harness v3 screenshot-mode bypass.
//
// The screenshot harness (/tmp/mg-screenshot-tool/capture-task-v3.mjs) sets
// `document.documentElement.dataset.snapshot = 'true'` via addInitScript so
// IntersectionObserver-gated entrance animations don't render opacity-0 in
// static full-page PNG captures. ScrollReveal honours both:
//   (a) prefers-reduced-motion (accessibility — pre-existing)
//   (b) data-snapshot="true" on <html> (new — verification harness)
// Either condition short-circuits to a plain <div>.
describe('ScrollReveal — C-8 snapshot bypass', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-snapshot');
  });

  it('short-circuits to a plain <div> (no opacity-0 cinematic entrance) when documentElement carries data-snapshot="true"', async () => {
    document.documentElement.setAttribute('data-snapshot', 'true');
    render(
      <ScrollReveal className="mg-test-wrapper">
        <span data-testid="payload">visible</span>
      </ScrollReveal>,
    );
    await waitFor(() => {
      const wrapper = screen.getByTestId('payload').parentElement as HTMLElement;
      // className passthrough — layout parity vs the motion.div path
      expect(wrapper.className).toBe('mg-test-wrapper');
      // motion.div with initial={{opacity: 0}} sets inline style.opacity='0';
      // the plain-div bypass path does NOT inject any inline opacity. This
      // is the contract a static-PNG harness depends on.
      expect(wrapper.style.opacity).toBe('');
    });
  });

  it('renders children in both the snapshot and the default-cinematic paths (regression pin for visibility)', () => {
    render(
      <ScrollReveal>
        <span data-testid="payload">visible</span>
      </ScrollReveal>,
    );
    expect(screen.getByTestId('payload')).toBeInTheDocument();
  });
});
