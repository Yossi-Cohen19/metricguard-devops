import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import FaqPage from '@/app/(public)/faq/page';

vi.mock('@/components/faq/audience-toggle.client', () => ({ AudienceToggle: () => null }));
vi.mock('@/components/faq/persona-cta-card.client', () => ({ PersonaCtaCard: () => null }));
vi.mock('@/components/faq/cross-audience-nudge.client', () => ({ CrossAudienceNudge: () => null }));

describe('Shared→Audience transition (Spec §6.4 dead-zone fix)', () => {
  it('replaces invisible <hr> with a labeled section divider', async () => {
    const ui = await FaqPage({ searchParams: Promise.resolve({}) });
    const { container } = render(ui as React.ReactElement);
    // No bare <hr> anymore
    expect(container.querySelector('hr')).toBeNull();
    // Eyebrow / divider element exists with the spec'd text
    const divider = container.querySelector('[data-testid="faq-section-divider"]');
    expect(divider).not.toBeNull();
    expect(divider!.textContent).toMatch(/Now pick your lens/i);
  });
  it('tightens transition margin to my-8 (was my-12)', async () => {
    const ui = await FaqPage({ searchParams: Promise.resolve({}) });
    const { container } = render(ui as React.ReactElement);
    const divider = container.querySelector('[data-testid="faq-section-divider"]');
    expect(divider!.className).toMatch(/\bmy-8\b/);
    expect(divider!.className).not.toMatch(/\bmy-12\b/);
  });
});
