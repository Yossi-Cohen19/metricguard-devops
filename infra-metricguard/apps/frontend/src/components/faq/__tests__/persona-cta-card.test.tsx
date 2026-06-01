import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PersonaCtaCard } from '@/components/faq/persona-cta-card.client';

const emitSpy = vi.fn();
vi.mock('@/lib/marketing/analytics', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, emitMarketingEvent: (...args: unknown[]) => emitSpy(...args) };
});
beforeEach(() => emitSpy.mockReset());

describe('<PersonaCtaCard>', () => {
  it('developer variant shows "Open the docs" + pip install copy button', () => {
    render(<PersonaCtaCard audience="developer" />);
    expect(screen.getByRole('link', { name: /open the docs/i })).toBeDefined();
    expect(screen.getByRole('button', { name: /pip install metricguard/i })).toBeDefined();
  });

  it('manager variant shows trial CTA + Calendly link', () => {
    render(<PersonaCtaCard audience="manager" />);
    expect(screen.getByRole('link', { name: /start 14-day enterprise trial/i })).toBeDefined();
    expect(screen.getByRole('link', { name: /book a 20-min roi walkthrough/i })).toBeDefined();
  });

  it('primary CTA carries the FAQ-persona-glow-hover class (single permitted FAQ glow per Spec §6.7)', () => {
    render(<PersonaCtaCard audience="developer" />);
    const primary = screen.getByRole('link', { name: /open the docs/i });
    expect(primary.className).toContain('faq-persona-glow-hover');
  });

  it('emits faq_persona_cta_click on primary CTA click', () => {
    render(<PersonaCtaCard audience="manager" />);
    fireEvent.click(screen.getByRole('link', { name: /start 14-day enterprise trial/i }));
    expect(emitSpy).toHaveBeenCalledWith('faq_persona_cta_click', { audience: 'manager', target: 'trial' });
  });
});
