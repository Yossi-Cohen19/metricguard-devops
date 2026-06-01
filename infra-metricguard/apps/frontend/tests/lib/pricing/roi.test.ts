import { describe, it, expect } from 'vitest';
import { computeMonthlyCost, DATADOG_PER_METRIC_USD, INCIDENT_REFERENCE_USD } from '@/lib/pricing/roi';
import { CREDIT_BASE_PRICE, ENTERPRISE_MONTHLY_USD } from '@/lib/pricing';

describe('computeMonthlyCost', () => {
  it('returns PAYG = repos * scansPerPR * 22 working-days * $50 (working-day floor)', () => {
    const r = computeMonthlyCost({ repos: 1, scansPerPR: 1, engineers: 1 });
    expect(r.payg).toBe(1 * 1 * 22 * CREDIT_BASE_PRICE);
    expect(r.enterprise).toBe(ENTERPRISE_MONTHLY_USD);
  });

  it('break-even at repos*scansPerPR ≈ ceil(ENTERPRISE / (22 * BASE)) = 1', () => {
    const r = computeMonthlyCost({ repos: 1, scansPerPR: 1, engineers: 1 });
    expect(r.breakeven.repos).toBe(1);
    expect(r.breakeven.scansPerPR).toBe(1);
  });

  it('crosses Enterprise once 2 repos * 1 scan/PR exceeds $999', () => {
    const r = computeMonthlyCost({ repos: 2, scansPerPR: 1, engineers: 5 });
    expect(r.payg).toBeGreaterThan(r.enterprise);
  });

  it('vsIncident.paybackScans = ceil(INCIDENT / CREDIT_BASE_PRICE) regardless of inputs', () => {
    const r = computeMonthlyCost({ repos: 10, scansPerPR: 5, engineers: 50 });
    expect(r.vsIncident.paybackScans).toBe(Math.ceil(INCIDENT_REFERENCE_USD / CREDIT_BASE_PRICE));
  });

  it('vsIncident.savings = INCIDENT - min(payg, enterprise) clamped >= 0', () => {
    const r = computeMonthlyCost({ repos: 1, scansPerPR: 1, engineers: 1 });
    const expected = Math.max(0, INCIDENT_REFERENCE_USD - Math.min(r.payg, r.enterprise));
    expect(r.vsIncident.savings).toBe(expected);
  });

  it('clamps inputs to spec ranges (repos 1-500, scansPerPR 1-20, engineers 1-200)', () => {
    const r = computeMonthlyCost({ repos: 9999, scansPerPR: 9999, engineers: 9999 });
    expect(r.payg).toBe(500 * 20 * 22 * CREDIT_BASE_PRICE);
  });

  it('exports the Datadog per-metric reference for the footnote', () => {
    expect(DATADOG_PER_METRIC_USD).toBe(0.05);
  });
});
