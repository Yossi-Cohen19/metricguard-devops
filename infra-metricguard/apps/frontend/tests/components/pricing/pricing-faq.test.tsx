import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PricingFaq } from '@/components/pricing/pricing-faq.client';
import { PRICING_FAQ } from '@/app/(public)/pricing/_data/pricing-faq';

const emitSpy = vi.fn();
vi.mock('@/lib/marketing/analytics', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, emitMarketingEvent: (...args: unknown[]) => emitSpy(...args) };
});

describe('<PricingFaq>', () => {
  beforeEach(() => {
    emitSpy.mockReset();
    window.location.hash = '';
  });

  it('renders exactly the 8 pricing-specific questions from spec §5.5', () => {
    render(<PricingFaq items={PRICING_FAQ} />);
    expect(PRICING_FAQ).toHaveLength(8);
    expect(screen.getByText(/what counts as a scan/i)).toBeInTheDocument();
    expect(screen.getByText(/do credits expire/i)).toBeInTheDocument();
    // 2026-06-09 — volume question text rewritten ("Is there volume
    // pricing above 50 credits?" → "What about volume above 50 credits
    // or private deployment?") as part of the pricing FAQ realignment.
    expect(screen.getByText(/volume above 50 credits or private deployment/i)).toBeInTheDocument();
  });

  it('emits FAQPage JSON-LD with exactly the 8 questions and acceptedAnswers', () => {
    render(<PricingFaq items={PRICING_FAQ} />);
    const script = document.querySelector('script[type="application/ld+json"]');
    expect(script).not.toBeNull();
    const json = JSON.parse(script!.textContent ?? '{}');
    expect(json['@type']).toBe('FAQPage');
    expect(json.mainEntity).toHaveLength(8);
    expect(json.mainEntity[0]['@type']).toBe('Question');
    expect(json.mainEntity[0].acceptedAnswer['@type']).toBe('Answer');
  });

  it('keeps the offline answer identical in the accordion and pricing JSON-LD', () => {
    render(<PricingFaq items={PRICING_FAQ} />);
    const source = PRICING_FAQ.find((item) => item.id === 'faq-air-gap');
    const script = document.querySelector('script[type="application/ld+json"]');
    const json = JSON.parse(script?.textContent ?? '{}');
    const structured = json.mainEntity.find(
      (entry: { name: string }) => entry.name === source?.question,
    );

    expect(source).toBeDefined();
    expect(structured.acceptedAnswer.text).toBe(source?.answer);
    expect(structured.acceptedAnswer.text).toContain('Credits cannot scan offline');
    expect(structured.acceptedAnswer.text).toContain('not block explicit uploads');
  });

  it('fires pricing_faq_open with question_id when an item is expanded', async () => {
    const user = userEvent.setup();
    render(<PricingFaq items={PRICING_FAQ} />);
    await user.click(screen.getByRole('button', { name: /what counts as a scan/i }));
    expect(emitSpy).toHaveBeenCalledWith('pricing_faq_open', { question_id: 'faq-what-is-a-scan' });
  });

  it('renders a deep-link to /faq for full answers', () => {
    render(<PricingFaq items={PRICING_FAQ} />);
    expect(screen.getByRole('link', { name: /full FAQ/i })).toHaveAttribute('href', '/faq');
  });
});
