import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { AudienceAwareList } from '@/components/faq/audience-aware-list.client';
import { AUDIENCE_AWARE_FAQ } from '@/app/(public)/faq/faq-data';

describe('<AudienceAwareList> — SEO discipline (Spec §6.2)', () => {
  it('renders BOTH developer and manager blocks in the DOM regardless of current', () => {
    const { container } = render(<AudienceAwareList current="developer" />);
    expect(container.querySelector('[data-audience="developer"]')).toBeTruthy();
    expect(container.querySelector('[data-audience="manager"]')).toBeTruthy();
  });

  it('uses visibility:hidden + height:0 + aria-hidden=true on the inactive block (NEVER display:none)', () => {
    const { container } = render(<AudienceAwareList current="developer" />);
    const inactive = container.querySelector<HTMLElement>('[data-audience="manager"]');
    expect(inactive).toBeTruthy();
    expect(inactive!.getAttribute('aria-hidden')).toBe('true');
    const style = inactive!.getAttribute('style') ?? '';
    expect(style).toMatch(/visibility:\s*hidden/);
    expect(style).toMatch(/height:\s*0/);
    expect(style).not.toMatch(/display:\s*none/);
  });

  it('active block has aria-hidden=false and no visibility:hidden', () => {
    const { container } = render(<AudienceAwareList current="manager" />);
    const active = container.querySelector<HTMLElement>('[data-audience="manager"]');
    expect(active!.getAttribute('aria-hidden')).toBe('false');
    const style = active!.getAttribute('style') ?? '';
    expect(style).not.toMatch(/visibility:\s*hidden/);
  });

  it('renders every developer question title in the DOM (12 entries)', () => {
    const { container } = render(<AudienceAwareList current="developer" />);
    const devBlock = container.querySelector('[data-audience="developer"]')!;
    const allDevQs = AUDIENCE_AWARE_FAQ.developer.groups.flatMap((g) => g.entries.map((e) => e.q));
    for (const q of allDevQs) {
      expect(devBlock.textContent).toContain(q);
    }
  });

  it('renders every manager question title in the DOM even when current=developer', () => {
    const { container } = render(<AudienceAwareList current="developer" />);
    const mgrBlock = container.querySelector('[data-audience="manager"]')!;
    const allMgrQs = AUDIENCE_AWARE_FAQ.manager.groups.flatMap((g) => g.entries.map((e) => e.q));
    for (const q of allMgrQs) {
      expect(mgrBlock.textContent).toContain(q);
    }
  });
});
