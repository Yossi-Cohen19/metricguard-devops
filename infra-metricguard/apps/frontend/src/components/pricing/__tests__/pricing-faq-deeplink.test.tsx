import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { PricingFaq } from '../pricing-faq.client';
import { PRICING_FAQ } from '@/app/(public)/pricing/_data/pricing-faq';

beforeEach(() => {
  history.replaceState(null, '', '/pricing');
});

describe('PricingFaq deep-link behavior (Spec §5.5)', () => {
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

});
