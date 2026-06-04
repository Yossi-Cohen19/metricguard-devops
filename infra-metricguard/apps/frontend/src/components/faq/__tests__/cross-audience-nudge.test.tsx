import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CrossAudienceNudge } from '@/components/faq/cross-audience-nudge.client';

const writeText = vi.fn().mockResolvedValue(undefined);
Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: { writeText },
});

const emitSpy = vi.fn();
vi.mock('@/lib/marketing/analytics', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, emitMarketingEvent: (...args: unknown[]) => emitSpy(...args) };
});
beforeEach(() => {
  writeText.mockClear();
  emitSpy.mockReset();
});

describe('<CrossAudienceNudge>', () => {
  it('developer current → copy button writes the manager-flavored URL', () => {
    render(<CrossAudienceNudge current="developer" origin="https://metricguard.io" />);
    fireEvent.click(screen.getByRole('button', { name: /copy share link/i }));
    expect(writeText).toHaveBeenCalledWith('https://metricguard.io/faq?audience=manager');
  });

  it('manager current → copy button writes the developer-flavored URL', () => {
    render(<CrossAudienceNudge current="manager" origin="https://metricguard.io" />);
    fireEvent.click(screen.getByRole('button', { name: /copy share link/i }));
    expect(writeText).toHaveBeenCalledWith('https://metricguard.io/faq?audience=dev');
  });

  it('emits faq_cross_audience_link_copy with the other audience', () => {
    render(<CrossAudienceNudge current="developer" origin="https://metricguard.io" />);
    fireEvent.click(screen.getByRole('button', { name: /copy share link/i }));
    expect(emitSpy).toHaveBeenCalledWith('faq_cross_audience_link_copy', { other: 'manager' });
  });
});

// Inc 3 Task 3.7 — Spec §6.8: restore full "toggle persists in their browser"
// copy + add a SPRING.snappy "Link copied — opens straight to the [other] view"
// toast so users see acknowledgment of the click. We rely on real timers and
// findByText's built-in polling so the writeText promise can resolve.
describe('CrossAudienceNudge — Spec §6.8 copy + toast (Inc 3 Task 3.7)', () => {
  it('renders full spec copy "toggle persists in their browser"', () => {
    render(<CrossAudienceNudge current="developer" origin="https://x" />);
    expect(screen.getByText(/toggle persists in their browser/i)).toBeInTheDocument();
  });

  it('developer current → toast says "engineering leader view" on copy', async () => {
    render(<CrossAudienceNudge current="developer" origin="https://x" />);
    fireEvent.click(screen.getByRole('button', { name: /copy share link/i }));
    // findByText polls until the writeText promise resolves + setCopied(true) flushes.
    expect(
      await screen.findByText(/Link copied — opens straight to the engineering leader view/i),
    ).toBeInTheDocument();
  });

  it('manager current → toast says "developer view" on copy', async () => {
    render(<CrossAudienceNudge current="manager" origin="https://x" />);
    fireEvent.click(screen.getByRole('button', { name: /copy share link/i }));
    expect(
      await screen.findByText(/Link copied — opens straight to the developer view/i),
    ).toBeInTheDocument();
  });

  it('toast auto-dismisses after ~1.8s', async () => {
    render(<CrossAudienceNudge current="developer" origin="https://x" />);
    fireEvent.click(screen.getByRole('button', { name: /copy share link/i }));
    expect(await screen.findByText(/Link copied/i)).toBeInTheDocument();
    // waitForElementToBeRemoved would also work; use a generous real-timer wait
    // because the test runs against a real 1800ms setTimeout in the component.
    await new Promise((r) => setTimeout(r, 2000));
    expect(screen.queryByText(/Link copied/i)).toBeNull();
  }, 5000);
});
