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

  it('does not market MG_LICENSE_OFFLINE as Credits support or a process-wide egress block', () => {
    const answer = PRICING_FAQ.find((item) => item.id === 'faq-air-gap')?.answer;
    expect(answer).toContain('Credits scans require access to the MetricGuard API');
    expect(answer).toContain('Enterprise can use an installed signed license');
    expect(answer).toContain('does not block uploads');
    expect(answer).toContain('dependency downloads');
    expect(answer).toContain('runner, container, or network boundary');
    expect(answer).not.toContain('runs entirely');
  });

  it('explains when a completed Credits scan consumes its reservation', () => {
    const scan = PRICING_FAQ.find((item) => item.id === 'faq-what-is-a-scan')?.answer;
    const refund = PRICING_FAQ.find((item) => item.id === 'faq-refund-policy')?.answer;

    expect(scan).toContain('after the local report is written');
    expect(scan).toContain('policy or severity gate returns a nonzero result');
    expect(scan).toContain('no credit is consumed');
    expect(scan).toContain('writes a reconciliation file');
    expect(refund).not.toContain('Failed or incomplete scans do not consume credits');
  });

  // D-23 (Yossi-ruled, 2026-07-22). The pricing FAQ previously said credit
  // purchases were "final and non-refundable" while /refunds said they are
  // "generally final" with support-approved exceptions. The pricing surface
  // must not state a harder policy than the published one.
  it('states the refund posture published on /refunds, not a harder one', () => {
    const refund = PRICING_FAQ.find((item) => item.id === 'faq-refund-policy');

    expect(refund?.answer).toContain('generally final');
    expect(refund?.answer).toContain('reviewed by support and approved case-by-case');
    expect(refund?.answer).not.toMatch(/non-refundable/i);
    expect(refund?.link).toEqual({
      href: '/refunds',
      label: 'Read the Refund and Cancellation Policy',
    });
  });

  it('does not advertise unverified annual, currency, or cancellation terms', () => {
    const billing = PRICING_FAQ.find((item) => item.id === 'faq-enterprise-billing')?.answer ?? '';
    expect(billing).toContain('$750 monthly list price');
    expect(billing).not.toMatch(/annual|EUR|GBP|cancelled at any time/i);
  });
});
