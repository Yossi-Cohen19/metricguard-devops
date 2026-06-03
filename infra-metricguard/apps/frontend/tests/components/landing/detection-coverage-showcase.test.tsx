import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { DetectionCoverageShowcase } from '@/components/landing/detection-coverage-showcase.client';
import { TRAP_SNIPPETS } from '@/lib/marketing/trap-snippets';

function setReducedMotion(value: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((q: string) => ({
      matches: q.includes('reduce') && value,
      media: q,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  setReducedMotion(false);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('<DetectionCoverageShowcase /> (Plan 4 Phase 1 Task 5.6)', () => {
  it('auto-rotates the snippet every intervalMs', () => {
    render(<DetectionCoverageShowcase intervalMs={4000} />);
    const first = screen.getByTestId('coverage-snippet').textContent;
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    const second = screen.getByTestId('coverage-snippet').textContent;
    expect(second).not.toBe(first);
  });

  it(`strip shows 1/${TRAP_SNIPPETS.length} on initial paint`, () => {
    render(<DetectionCoverageShowcase />);
    expect(screen.getByTestId('coverage-pointer')).toHaveTextContent(
      `1/${TRAP_SNIPPETS.length}`,
    );
  });

  it('does not rotate when prefers-reduced-motion is reduce', () => {
    setReducedMotion(true);
    render(<DetectionCoverageShowcase intervalMs={4000} />);
    const first = screen.getByTestId('coverage-snippet').textContent;
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.getByTestId('coverage-snippet').textContent).toBe(first);
  });

  it('renders the Live Detection Examples section heading', () => {
    render(<DetectionCoverageShowcase />);
    expect(
      screen.getByRole('heading', { name: /live detection examples/i }),
    ).toBeInTheDocument();
  });
});
