// Spec 2 §8.2(e) — pure function that computes the 4 pills shown in
// SettingsHealthStrip from data the RSC page already fetches. No I/O.
// Returns [] for healthy free-tier orgs so the strip renders nothing.

export type HealthTone = 'ok' | 'warn' | 'danger' | 'info';

export interface HealthPill {
  id: 'license' | 'jwt' | 'webhook' | 'demoMode';
  label: string;
  tone: HealthTone;
  hrefAnchor: string;
}

export interface HealthInput {
  licenseProvisioned: boolean;
  expiresAt: string | null;
  lastWebhookAt: string | null;
  demoMode: boolean;
  tier: 'free' | 'credits' | 'enterprise' | 'pro' | string;
  now: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function isPaying(tier: string): boolean {
  return tier === 'enterprise' || tier === 'pro' || tier === 'credits';
}

export function deriveSettingsHealth(input: HealthInput): HealthPill[] {
  const pills: HealthPill[] = [];
  if (!isPaying(input.tier) && input.licenseProvisioned && !input.demoMode) {
    return [];
  }

  pills.push({
    id: 'license',
    label: input.licenseProvisioned ? 'License provisioned' : 'Provisioning…',
    tone: input.licenseProvisioned ? 'ok' : 'warn',
    hrefAnchor: '#license-key',
  });

  if (input.expiresAt) {
    const exp = new Date(input.expiresAt).getTime();
    const remaining = exp - input.now;
    let tone: HealthTone = 'ok';
    if (remaining < 7 * DAY_MS) tone = 'danger';
    else if (remaining < 30 * DAY_MS) tone = 'warn';
    pills.push({
      id: 'jwt',
      label: `JWT valid through ${new Date(exp).toISOString().slice(0, 10)}`,
      tone,
      hrefAnchor: '#license-key',
    });
  }

  if (isPaying(input.tier)) {
    const last = input.lastWebhookAt ? new Date(input.lastWebhookAt).getTime() : 0;
    const stale = input.now - last > 2 * HOUR_MS;
    pills.push({
      id: 'webhook',
      label: last ? `Stripe webhook ${new Date(last).toISOString().slice(11, 16)}Z` : 'Stripe webhook never seen',
      tone: !last ? 'danger' : stale ? 'warn' : 'ok',
      hrefAnchor: '#billing',
    });
  }

  pills.push({
    id: 'demoMode',
    label: input.demoMode ? 'Demo Mode ON' : 'Demo Mode OFF',
    tone: input.demoMode ? 'info' : 'ok',
    hrefAnchor: '#demo-mode',
  });

  return pills;
}
