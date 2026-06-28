import { describe, it, expect } from 'vitest';

// P5-ADMIN-007 (Batch C1): the Webhook Activity card raises a "drought" alarm
// when no successful Stripe webhook has arrived within the threshold window.
// webhookDroughtStatus is the pure classifier (now injected for testability).

import { webhookDroughtStatus } from '@/lib/admin-webhook';

const HOUR = 3600_000;
const NOW = 1_700_000_000_000;

describe('webhookDroughtStatus', () => {
  it('reports no events when last_event_at is null', () => {
    const s = webhookDroughtStatus(null, NOW);
    expect(s.hasEvents).toBe(false);
    expect(s.isDrought).toBe(false);
  });

  it('is not a drought when the last event is recent', () => {
    const last = new Date(NOW - 2 * HOUR).toISOString();
    const s = webhookDroughtStatus(last, NOW, 24);
    expect(s.hasEvents).toBe(true);
    expect(s.isDrought).toBe(false);
    expect(s.silenceMs).toBe(2 * HOUR);
  });

  it('is a drought when silence exceeds the threshold', () => {
    const last = new Date(NOW - 30 * HOUR).toISOString();
    const s = webhookDroughtStatus(last, NOW, 24);
    expect(s.isDrought).toBe(true);
    expect(s.silenceMs).toBe(30 * HOUR);
  });

  it('clamps a future timestamp (clock skew) to zero silence, no drought', () => {
    const last = new Date(NOW + 5 * HOUR).toISOString();
    const s = webhookDroughtStatus(last, NOW, 24);
    expect(s.silenceMs).toBe(0);
    expect(s.isDrought).toBe(false);
  });
});
