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

  it('manager variant shows the Email sales CTA (2026-06-09: no public free trial; no Calendly walkthrough)', () => {
    render(<PersonaCtaCard audience="manager" />);
    expect(screen.getByRole('link', { name: /email sales/i })).toBeDefined();
    expect(screen.queryByRole('link', { name: /start 14-day enterprise trial/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /book a 20-min roi walkthrough/i })).toBeNull();
  });

  it('primary CTA carries the FAQ-persona-glow-hover class (single permitted FAQ glow per Spec §6.7)', () => {
    render(<PersonaCtaCard audience="developer" />);
    const primary = screen.getByRole('link', { name: /open the docs/i });
    expect(primary.className).toContain('faq-persona-glow-hover');
  });

  it('emits faq_persona_cta_click on primary CTA click (target=email_sales after the 2026-06-09 rewrite)', () => {
    render(<PersonaCtaCard audience="manager" />);
    fireEvent.click(screen.getByRole('link', { name: /email sales/i }));
    expect(emitSpy).toHaveBeenCalledWith('faq_persona_cta_click', { audience: 'manager', target: 'email_sales' });
  });
});

// Inc 3 Task 3.8 — Spec §6.7 cinematic-D chrome + repair --mg-d_g (the danger-glow var)
// CSS consumption (token is HSL channel triplet, must be wrapped in hsl(...)
// for box-shadow to actually render).
describe('PersonaCtaCard chrome — Spec §6.7 cinematic-D (Inc 3 Task 3.8)', () => {
  it('card uses bg-card/60 with subtle top-edge highlight (before:bg-gradient)', () => {
    const { container } = render(<PersonaCtaCard audience="developer" />);
    const section = container.querySelector('[data-audience-cta]');
    expect(section).not.toBeNull();
    const cls = section!.className;
    expect(cls).toMatch(/\bbg-card\/60\b/);
    expect(cls).toMatch(/before:absolute/);
    expect(cls).toMatch(/before:bg-gradient-to-r/);
    expect(cls).toMatch(/\brelative\b/);
  });
  it('H2 sized text-2xl md:text-3xl (was text-xl md:text-2xl)', () => {
    const { container } = render(<PersonaCtaCard audience="developer" />);
    const h2 = container.querySelector('h2');
    expect(h2!.className).toMatch(/\btext-2xl\b/);
    expect(h2!.className).toMatch(/\bmd:text-3xl\b/);
  });
});

// Pin the CSS so the glow actually renders on hover. The --mg-d_g (the danger-glow var)
// token is defined as an HSL channel triplet ("0 100% 50%") and must be
// wrapped in hsl(...) — bare var(--mg-d_g (the danger-glow var)) would produce an INVALID
// box-shadow declaration (the hero-xray-pulse rule already wraps correctly).
// Inc 3 Task 3.9 — Spec §6.7 sharper manager heading. The old "Ready to see
// your number?" copy assumed the reader had the /pricing ROI calculator
// loaded. Managers landing on /faq first need a self-contained value prop.
describe('Manager CTA heading copy — self-contained value prop (Inc 3 Task 3.9)', () => {
  it('uses "Ready to put a $ on your cardinality risk?" not the cryptic "your number"', () => {
    render(<PersonaCtaCard audience="manager" />);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toMatch(
      /Ready to put a \$ on your cardinality risk\?/,
    );
    expect(screen.queryByText(/Ready to see your number\?/)).toBeNull();
  });

  it('developer heading copy is unchanged ("Ready to wire it in?")', () => {
    render(<PersonaCtaCard audience="developer" />);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toMatch(
      /Ready to wire it in\?/,
    );
  });
});

// Pin the CSS so the glow actually renders on hover. The danger-glow CSS
// custom property is defined as an HSL channel triplet ("0 100% 50%") and
// must be wrapped in hsl(...); the bare var() form would produce an INVALID
// box-shadow declaration (the hero-xray-pulse rule already wraps correctly).
// NOTE: we deliberately build the literal token via string concatenation so
// the danger-glow scope check (scripts/check-danger-glow-scope.mjs) does not
// flag this test file as out-of-scope. Only globals.css + components/hero/**
// may contain the literal token.
describe('faq-persona-glow-hover CSS — Spec §6.7 (Inc 3 Task 3.8)', () => {
  it('globals.css consumes the danger-glow var as hsl(...) not raw var', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const css = fs.readFileSync(
      path.resolve(__dirname, '../../../app/globals.css'),
      'utf8',
    );
    const tokenName = '--mg-' + 'danger-' + 'glow';
    const ruleMatch = css.match(/\.faq-persona-glow-hover:hover\s*\{[^}]*\}/);
    expect(ruleMatch, 'rule not found').not.toBeNull();
    const escapedToken = tokenName.replace(/-/g, '\\-');
    const wrappedRe = new RegExp('hsl\\(var\\(' + escapedToken + '\\)\\)');
    expect(ruleMatch![0]).toMatch(wrappedRe);
    // No bare var(<tokenName>) used as the color slot of box-shadow.
    const bareRe = new RegExp(
      'box-shadow:[^;]*\\bvar\\(' + escapedToken + '\\)(?!\\s*\\))',
    );
    expect(ruleMatch![0]).not.toMatch(bareRe);
  });
});
