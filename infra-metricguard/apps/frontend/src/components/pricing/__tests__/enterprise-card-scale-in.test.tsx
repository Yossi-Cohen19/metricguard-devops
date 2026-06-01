import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render } from '@testing-library/react';
import * as motionDom from 'motion-dom';
import { EnterpriseCardScaleIn } from '../enterprise-card-scale-in.client';

function mockMatchMedia(reduced: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: reduced && query.includes('reduce'),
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

describe('<EnterpriseCardScaleIn />', () => {
  beforeEach(() => {
    // Reset motion-dom singleton so initPrefersReducedMotion re-runs
    // with the fresh matchMedia mock on each test.
    motionDom.hasReducedMotionListener.current = false;
    motionDom.prefersReducedMotion.current = null;
    mockMatchMedia(false);
  });

  it('wraps children and exposes a data-motion-duration attribute', () => {
    const { container } = render(<EnterpriseCardScaleIn><div>card</div></EnterpriseCardScaleIn>);
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.getAttribute('data-motion-duration')).toBe('320');
  });

  it('collapses duration to 0.01 (ms) when prefers-reduced-motion is set', () => {
    mockMatchMedia(true);
    const { container } = render(<EnterpriseCardScaleIn><div>card</div></EnterpriseCardScaleIn>);
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.getAttribute('data-motion-duration')).toBe('0.01');
  });
});
