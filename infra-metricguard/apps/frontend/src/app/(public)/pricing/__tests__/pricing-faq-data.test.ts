import { describe, it, expect } from 'vitest';
import { PRICING_FAQ } from '../_data/pricing-faq';

describe('PRICING_FAQ data — Spec §5.5 8 mandatory questions', () => {
  const ids = PRICING_FAQ.map((i) => i.id);

  it('contains all 4 buyer-objection questions (2026-06-09: faq-trial-enterprise → faq-evaluate-before-buying, removing the public free-trial language)', () => {
    expect(ids).toContain('faq-evaluate-before-buying');
    expect(ids).toContain('faq-enterprise-billing');
    expect(ids).toContain('faq-air-gap');
    expect(ids).toContain('faq-self-hosted');
  });

  it('keeps the 4 spec questions already present', () => {
    expect(ids).toContain('faq-what-is-a-scan');
    expect(ids).toContain('faq-do-credits-expire');
    expect(ids).toContain('faq-volume-pricing');
    expect(ids).toContain('faq-refund-policy');
  });

  it('has 8 questions total (spec §5.5 says 8-10; 8 is the canonical set)', () => {
    expect(PRICING_FAQ).toHaveLength(8);
  });

  it('every question has a non-empty answer', () => {
    PRICING_FAQ.forEach((i) => {
      expect(i.answer.length).toBeGreaterThan(20);
      expect(i.question.length).toBeGreaterThan(0);
    });
  });
});
