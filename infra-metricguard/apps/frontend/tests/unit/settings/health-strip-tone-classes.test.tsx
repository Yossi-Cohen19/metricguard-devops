import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { SettingsHealthStrip } from '@/components/dashboard/settings-health-strip';

// Spec §8.2(e): pills MUST visually differentiate ok/warn/danger.
// CSS vars --mg-warn/--mg-danger/--mg-ok hold raw HSL triplets (e.g.
// '38 92% 50%'), so Tailwind border-[--mg-warn] passes a non-color value
// and the pill stays neutral. Wrap with hsl(var(...)) so the color binds.

describe('SettingsHealthStrip — pill tone classes bind real colors', () => {
  function html(): string {
    const { container } = render(
      <SettingsHealthStrip
        licenseProvisioned={true}
        expiresAt={'2026-12-31T00:00:00Z'}
        lastWebhookAt={null}
        showWebhookHealth={true}
        tier='enterprise'
      />
    );
    return container.innerHTML;
  }

  it('uses hsl(var(--mg-…)) wrapped color values, never bare --mg- arbitrary values', () => {
    const out = html();
    // The new (correct) pattern:
    expect(out).toMatch(/border-\[hsl\(var\(--mg-danger\)\)\]/);
    // The broken (old) pattern must be gone:
    expect(out).not.toMatch(/border-\[--mg-warn\]/);
    expect(out).not.toMatch(/border-\[--mg-danger\]/);
  });

  it('renders the Stripe-webhook-never-seen pill in danger tone, not info/neutral', () => {
    const out = html();
    // The webhook pill text appears AND carries the danger color class
    expect(out).toContain('Stripe webhook never seen');
    // The classifier (deriveSettingsHealth) returns tone=danger for last=0
    // on paying tier; the rendered class must match.
    const webhookPill = out.match(/<a[^>]*href="#billing"[^>]*>/)?.[0] ?? '';
    expect(webhookPill).toMatch(/border-\[hsl\(var\(--mg-danger\)\)\]/);
  });
});
