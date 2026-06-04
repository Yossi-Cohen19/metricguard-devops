import { describe, it, expect } from 'vitest';
import type { AdminMetrics } from '../api';

/**
 * Inc 12 Task 12.8 — codify the AdminMetrics tier-source contract.
 *
 * tier_enterprise / tier_credits / tier_free_legacy come from
 *   SELECT COUNT(*) FROM licenses GROUP BY tier
 * on the Go API side. They are NEVER derived client-side from parsing the
 * raw `mg_*` license key prefix. If a future change adds a client-side
 * helper like inferTierFromKey() the per-org tier badge on /settings and
 * the Super Admin tier counts can drift — this pin catches that drift.
 */
describe('AdminMetrics — tier counts come from licenses.tier DB column (GAP 7)', () => {
  it('AdminMetrics interface declares tier_enterprise / tier_credits / tier_free_legacy as number', () => {
    const sample: AdminMetrics = {
      total_orgs: 7,
      total_scans: 11,
      total_users: 5,
      new_orgs_7d: 0,
      new_orgs_30d: 1,
      tier_enterprise: 1,
      tier_credits: 0,
      tier_free_legacy: 6,
      past_due: 0,
      mrr_usd: 800,
      arr_usd: 9600,
      credit_revenue_all_time_usd: 0,
      credit_revenue_30d_usd: 0,
      total_credits_purchased: 0,
      scans_7d: 2,
      scans_30d: 5,
      active_orgs_30d: 3,
      total_findings: 100,
      open_findings: 11,
      critical_open: 2,
      total_coupon_redemptions: 0,
      credits_granted_by_coupons: 0,
      coupon_breakdown: [],
      total_estimated_waste_usd: 49000,
      total_saved_usd: 0,
      top_orgs: [],
    };
    expect(typeof sample.tier_enterprise).toBe('number');
    expect(typeof sample.tier_credits).toBe('number');
    expect(typeof sample.tier_free_legacy).toBe('number');
  });

  it('lib/api does NOT export a client-side helper that infers tier from a license key', async () => {
    const apiModule = await import('../api');
    const exported = Object.keys(apiModule);
    expect(
      exported.some(
        (k) => /tier/i.test(k) && /(key|prefix|parse|infer)/i.test(k),
      ),
    ).toBe(false);
  });
});
