import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { PricingFaq } from '../pricing-faq.client';
import { PRICING_FAQ } from '@/app/(public)/pricing/_data/pricing-faq';

// Override the analytics module so we don't depend on global window.posthog wiring.
const captureMock = vi.fn();
vi.mock('@/lib/marketing/analytics', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, emitMarketingEvent: (...args: unknown[]) => captureMock(...args) };
});

beforeEach(() => {
  captureMock.mockReset();
  history.replaceState(null, '', '/pricing');
});

describe('PricingFaq deep-link + analytics (Spec §5.5 + §9)', () => {
  it('opens the accordion item whose id matches window.location.hash on mount', () => {
    history.replaceState(null, '', '/pricing#faq-air-gap');
    render(<PricingFaq items={PRICING_FAQ} />);
    const trigger = screen.getByRole('button', { name: /air-gap/i });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('updates window.location.hash when a question is opened', async () => {
    render(<PricingFaq items={PRICING_FAQ} />);
    const trigger = screen.getByRole('button', { name: /evaluate metricguard before buying/i });
    await act(async () => {
      fireEvent.click(trigger);
    });
    expect(window.location.hash).toBe('#faq-evaluate-before-buying');
  });

  it('emits pricing_faq_open event with question_id when an item is opened', async () => {
    render(<PricingFaq items={PRICING_FAQ} />);
    const trigger = screen.getByRole('button', { name: /self-hosted/i });
    await act(async () => {
      fireEvent.click(trigger);
    });
    expect(captureMock).toHaveBeenCalledWith(
      'pricing_faq_open',
      expect.objectContaining({ question_id: 'faq-self-hosted' }),
    );
  });

  it('does not fire pricing_faq_open when collapsing back to no-open', async () => {
    render(<PricingFaq items={PRICING_FAQ} />);
    const trigger = screen.getByRole('button', { name: /evaluate metricguard before buying/i });
    await act(async () => {
      fireEvent.click(trigger); // open
    });
    captureMock.mockClear();
    await act(async () => {
      fireEvent.click(trigger); // collapse
    });
    expect(captureMock).not.toHaveBeenCalled();
  });
});
