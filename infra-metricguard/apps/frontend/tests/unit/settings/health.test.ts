import { describe, it, expect } from 'vitest';
import { deriveSettingsHealth, type HealthInput } from '@/lib/settings/health';

const NOW = new Date('2026-05-31T12:00:00Z').getTime();

describe('deriveSettingsHealth', () => {
  it('returns 3 pills in fixed order for platform admins: license, jwt, webhook', () => {
    const out = deriveSettingsHealth({
      licenseProvisioned: true,
      expiresAt: '2026-12-31T00:00:00Z',
      lastWebhookAt: '2026-05-31T11:00:00Z',
      showWebhookHealth: true,
      tier: 'enterprise',
      now: NOW,
    } satisfies HealthInput);
    expect(out.map((p) => p.id)).toEqual(['license', 'jwt', 'webhook']);
  });

  it('marks JWT --mg-danger when expiring in < 7 days', () => {
    const out = deriveSettingsHealth({
      licenseProvisioned: true,
      expiresAt: '2026-06-03T00:00:00Z',
      lastWebhookAt: '2026-05-31T11:00:00Z',
      showWebhookHealth: true,
      tier: 'enterprise',
      now: NOW,
    });
    expect(out.find((p) => p.id === 'jwt')!.tone).toBe('danger');
  });

  it('marks webhook --mg-warn when > 2h stale for a paying platform-admin view', () => {
    const out = deriveSettingsHealth({
      licenseProvisioned: true,
      expiresAt: '2026-12-31T00:00:00Z',
      lastWebhookAt: '2026-05-31T08:00:00Z',
      showWebhookHealth: true,
      tier: 'enterprise',
      now: NOW,
    });
    expect(out.find((p) => p.id === 'webhook')!.tone).toBe('warn');
  });

  it('hides webhook health for paying non-platform-admin views', () => {
    const out = deriveSettingsHealth({
      licenseProvisioned: true,
      expiresAt: '2026-12-31T00:00:00Z',
      lastWebhookAt: null,
      showWebhookHealth: false,
      tier: 'enterprise',
      now: NOW,
    });
    expect(out.map((p) => p.id)).toEqual(['license', 'jwt']);
  });

  it('returns empty array for healthy free-tier org (no strip shown)', () => {
    const out = deriveSettingsHealth({
      licenseProvisioned: true,
      expiresAt: null,
      lastWebhookAt: null,
      showWebhookHealth: false,
      tier: 'free',
      now: NOW,
    });
    expect(out).toEqual([]);
  });

  it('every pill has a hrefAnchor pointing into the page', () => {
    const out = deriveSettingsHealth({
      licenseProvisioned: false,
      expiresAt: '2026-12-31T00:00:00Z',
      lastWebhookAt: '2026-05-31T11:00:00Z',
      showWebhookHealth: true,
      tier: 'enterprise',
      now: NOW,
    });
    for (const pill of out) {
      expect(pill.hrefAnchor.startsWith('#')).toBe(true);
    }
  });
});
