import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, beforeEach } from 'vitest';
import { PricingFaq } from '@/components/pricing/pricing-faq.client';
import { PRICING_FAQ } from '@/app/(public)/pricing/_data/pricing-faq';

describe('<PricingFaq>', () => {
  beforeEach(() => {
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
    expect(structured.acceptedAnswer.text).toContain('Credits scans require access to the MetricGuard API');
    expect(structured.acceptedAnswer.text).toContain('does not block uploads');
  });

  it('renders the /refunds policy link inside the refund answer (D-23)', async () => {
    render(<PricingFaq items={PRICING_FAQ} />);
    // Radix unmounts collapsed AccordionContent, so open the item first.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /refund policy for credits/i }));
    });
    expect(
      screen.getByRole('link', { name: /Read the Refund and Cancellation Policy/i }),
    ).toHaveAttribute('href', '/refunds');
  });

  it('keeps supplementary links out of the JSON-LD acceptedAnswer text', () => {
    render(<PricingFaq items={PRICING_FAQ} />);
    const source = PRICING_FAQ.find((item) => item.id === 'faq-refund-policy');
    const script = document.querySelector('script[type="application/ld+json"]');
    const json = JSON.parse(script?.textContent ?? '{}');
    const structured = json.mainEntity.find(
      (entry: { name: string }) => entry.name === source?.question,
    );
    expect(structured.acceptedAnswer.text).toBe(source?.answer);
    expect(structured.acceptedAnswer.text).not.toContain('Read the Refund and Cancellation Policy');
  });

  it('renders a deep-link to /faq for full answers', () => {
    render(<PricingFaq items={PRICING_FAQ} />);
    expect(screen.getByRole('link', { name: /full FAQ/i })).toHaveAttribute('href', '/faq');
  });
});
