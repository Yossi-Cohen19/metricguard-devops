import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { AudienceAwareList } from '@/components/faq/audience-aware-list.client';
import { AUDIENCE_AWARE_FAQ } from '@/app/(public)/faq/faq-data';

describe('<AudienceAwareList> — SEO discipline (Spec §6.2)', () => {
  it('renders shared + developer + manager blocks in the DOM regardless of current (Task 5.7 adds shared)', () => {
    const { container } = render(<AudienceAwareList current="developer" />);
    expect(container.querySelector('[data-audience="shared"]')).toBeTruthy();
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

  it('Task 5.7 — when current="everyone", the shared block is active (no visibility:hidden) and dev+mgr are hidden', () => {
    const { container } = render(<AudienceAwareList current="everyone" />);
    const shared = container.querySelector<HTMLElement>('[data-audience="shared"]');
    const dev = container.querySelector<HTMLElement>('[data-audience="developer"]');
    const mgr = container.querySelector<HTMLElement>('[data-audience="manager"]');
    expect(shared).toBeTruthy();
    expect(shared!.getAttribute('aria-hidden')).toBe('false');
    const sharedStyle = shared!.getAttribute('style') ?? '';
    expect(sharedStyle).not.toMatch(/visibility:\s*hidden/);
    expect(dev!.getAttribute('aria-hidden')).toBe('true');
    expect(mgr!.getAttribute('aria-hidden')).toBe('true');
  });

  it('Task 5.7 — when current="developer", shared block is hidden (visibility:hidden)', () => {
    const { container } = render(<AudienceAwareList current="developer" />);
    const shared = container.querySelector<HTMLElement>('[data-audience="shared"]');
    expect(shared).toBeTruthy();
    expect(shared!.getAttribute('aria-hidden')).toBe('true');
    const sharedStyle = shared!.getAttribute('style') ?? '';
    expect(sharedStyle).toMatch(/visibility:\s*hidden/);
  });

  it('Task 5.7 — shared block contains every "Start here" question (was the always-visible block on page.tsx)', () => {
    const { container } = render(<AudienceAwareList current="everyone" />);
    const sharedBlock = container.querySelector('[data-audience="shared"]')!;
    const allSharedQs = AUDIENCE_AWARE_FAQ.shared.groups.flatMap((g) => g.entries.map((e) => e.q));
    expect(allSharedQs.length).toBeGreaterThan(0);
    for (const q of allSharedQs) {
      expect(sharedBlock.textContent).toContain(q);
    }
  });

  it('Task 5.7 — preserves space-y-10 rhythm (Inc 3 Task 3.5)', () => {
    const { container } = render(<AudienceAwareList current="everyone" />);
    // The outer animated wrapper carries the rhythm class
    const wrapper = container.firstElementChild as HTMLElement | null;
    expect(wrapper).toBeTruthy();
    expect(wrapper!.className).toMatch(/\bspace-y-10\b/);
  });

  // Inc 3 Task 3.6 — Spec §6.4: clarify the shared "For everyone" block is
  // visible to every audience by adding a muted eyebrow above its heading.
  // Closes "GAP 4 — Shared block reads as missing third toggle state".
  it('Inc 3 Task 3.6 — shared block carries the "visible to both audiences" eyebrow', () => {
    const { container } = render(<AudienceAwareList current="everyone" />);
    const sharedBlock = container.querySelector('[data-audience="shared"]')!;
    const eyebrow = sharedBlock.querySelector('[data-testid="faq-shared-eyebrow"]');
    expect(eyebrow).not.toBeNull();
    expect(eyebrow!.textContent).toMatch(/visible to both audiences/i);
    expect(eyebrow!.className).toMatch(/tracking-widest/);
    expect(eyebrow!.className).toMatch(/text-muted-foreground/);
  });

  it('Inc 3 Task 3.6 — eyebrow appears only on the shared block, not dev/mgr', () => {
    const { container } = render(<AudienceAwareList current="everyone" />);
    const dev = container.querySelector('[data-audience="developer"]')!;
    const mgr = container.querySelector('[data-audience="manager"]')!;
    expect(dev.querySelector('[data-testid="faq-shared-eyebrow"]')).toBeNull();
    expect(mgr.querySelector('[data-testid="faq-shared-eyebrow"]')).toBeNull();
  });
});
