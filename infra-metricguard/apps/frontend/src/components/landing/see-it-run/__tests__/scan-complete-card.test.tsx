import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SeeItRunReducedMotionContext } from '../see-it-run-phase-context';
import { ScanCompleteCard } from '../scan-complete-card';

describe('ScanCompleteCard', () => {
  it('shows grade F, blast radius, and the three signal buckets when classified', () => {
    render(<ScanCompleteCard classified />);
    expect(screen.getByText('F')).toBeTruthy();
    // Default reducedMotion context = true, so the visible figure AND the
    // sr-only fallback both render the final $244,660/mo string. Use getAllByText
    // and assert at least one match (the visible row).
    expect(screen.getAllByText(/\$244,660\/mo/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/107/)).toBeTruthy();
    expect(screen.getByText(/True Danger/i)).toBeTruthy();
    expect(screen.getByText(/Noise/i)).toBeTruthy();
  });

  it('renders the final visible figure synchronously when reducedMotion=true (no count-up)', () => {
    render(
      <SeeItRunReducedMotionContext.Provider value={true}>
        <ScanCompleteCard classified />
      </SeeItRunReducedMotionContext.Provider>,
    );
    // The VISIBLE figure (not just sr-only) must match the final $244,660 immediately
    // when reducedMotion=true. The visible-row span has the yellow text-yellow-300 class
    // and contains "$<count>/mo". We assert it shows 244,660 not 0.
    const allMo = screen.getAllByText(/\/mo$/);
    const visible = allMo.find((el) => el.className.includes('text-yellow-300'));
    expect(visible).toBeTruthy();
    expect(visible!.textContent).toBe('$244,660/mo');
  });

  it('animates from 0 when reducedMotion=false (visible figure not final on first paint)', () => {
    // Default context value is true (static-complete). Without an explicit provider, the
    // card uses the default = true. To exercise the animation path we wrap with false.
    render(
      <SeeItRunReducedMotionContext.Provider value={false}>
        <ScanCompleteCard classified />
      </SeeItRunReducedMotionContext.Provider>,
    );
    const allMo = screen.getAllByText(/\/mo$/);
    const visible = allMo.find((el) => el.className.includes('text-yellow-300'));
    expect(visible).toBeTruthy();
    // useCountUp starts at 0; the first synchronous render before rAF ticks shows $0/mo
    // (or a low intermediate). The sr-only string is still the final $244,660/mo,
    // so the test against the visible-row should NOT be 244,660 on first paint.
    expect(visible!.textContent).not.toBe('$244,660/mo');
  });
});
