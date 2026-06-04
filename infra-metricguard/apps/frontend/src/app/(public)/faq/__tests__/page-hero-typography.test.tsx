import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import FaqPage from '@/app/(public)/faq/page';

vi.mock('@/components/faq/audience-toggle.client', () => ({ AudienceToggle: () => null }));
vi.mock('@/components/faq/audience-aware-list.client', () => ({ AudienceAwareList: () => null }));
vi.mock('@/components/faq/persona-cta-card.client', () => ({ PersonaCtaCard: () => null }));
vi.mock('@/components/faq/cross-audience-nudge.client', () => ({ CrossAudienceNudge: () => null }));

describe('FAQ hero typography (Spec §6.3)', () => {
  it('H1 uses 40/44 mobile + 56/60 desktop Inter ExtraBold', async () => {
    const ui = await FaqPage({ searchParams: Promise.resolve({}) });
    const { container } = render(ui as React.ReactElement);
    const h1 = container.querySelector('h1');
    expect(h1).not.toBeNull();
    const cls = h1!.className;
    expect(cls).toContain('text-[40px]');
    expect(cls).toContain('leading-[44px]');
    expect(cls).toContain('md:text-[56px]');
    expect(cls).toContain('md:leading-[60px]');
    expect(cls).toContain('font-extrabold');
    expect(cls).not.toMatch(/\btext-4xl\b/);
    expect(cls).not.toMatch(/\bmd:text-5xl\b/);
  });
});
