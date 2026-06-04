import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { hasReducedMotionListener, prefersReducedMotion } from 'motion-dom';
import { BundleLadder } from '@/components/credits/bundle-ladder';

function setReducedMotion(value: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((q: string) => ({
      matches: q.includes('prefers-reduced-motion') && value,
      media: q, addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    })),
  });
  // Force motion's lazy init to re-read matchMedia on the next useReducedMotion() call.
  hasReducedMotionListener.current = false;
  prefersReducedMotion.current = null;
}

describe('BundleCard recommended hover grow (Plan 4 Inc 10 Task 2)', () => {
  beforeEach(() => setReducedMotion(false));

  it('recommended card carries data-motion-layout-id="bundle-card-recommended"', () => {
    render(<BundleLadder />);
    const card = screen.getByTestId('bundle-card-25');
    expect(card.getAttribute('data-motion-layout-id')).toBe('bundle-card-recommended');
  });

  it('non-recommended cards do NOT carry the data-motion-layout-id attribute', () => {
    render(<BundleLadder />);
    for (const size of [1, 5, 10, 50]) {
      const card = screen.queryByTestId(`bundle-card-${size}`);
      if (card) expect(card.getAttribute('data-motion-layout-id')).toBeNull();
    }
  });

  it('under prefers-reduced-motion the recommended card has NO data-motion-layout-id', () => {
    setReducedMotion(true);
    render(<BundleLadder />);
    const card = screen.getByTestId('bundle-card-25');
    expect(card.getAttribute('data-motion-layout-id')).toBeNull();
  });
});
