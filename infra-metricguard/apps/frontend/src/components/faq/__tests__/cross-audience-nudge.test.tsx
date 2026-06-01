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
