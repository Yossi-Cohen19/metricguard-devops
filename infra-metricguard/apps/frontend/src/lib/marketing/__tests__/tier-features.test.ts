import { describe, it, expect } from 'vitest';
import {
  TIER_FEATURES,
  TIER_GROUPS,
  TIERS,
} from '../tier-features';

describe('tier-features data layer', () => {
  it('exposes exactly the two paid tiers in fixed column order (Credits, Enterprise)', () => {
    expect(TIERS).toEqual(['payg', 'enterprise']);
  });

  it('groups cover the 6 documented section headings', () => {
    expect(TIER_GROUPS.map((g) => g.id)).toEqual([
      'engines',
      'cicd',
      'reporting',
      'compliance',
      'support',
      'airgap',
    ]);
  });

  it('renders at least 22 feature rows across all groups', () => {
    expect(TIER_FEATURES.length).toBeGreaterThanOrEqual(22);
  });

  it('every row has a value for every tier (no undefined cells)', () => {
    for (const row of TIER_FEATURES) {
      for (const tier of TIERS) {
        expect(row.values[tier]).toBeDefined();
      }
    }
  });

  it('every row references a known group id', () => {
    const groupIds = new Set(TIER_GROUPS.map((g) => g.id));
    for (const row of TIER_FEATURES) {
      expect(groupIds.has(row.group)).toBe(true);
    }
  });

  it('row ids are unique (matrix React keys do not collide)', () => {
    const ids = TIER_FEATURES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('offers Action scans to both plans while keeping the two Enterprise controls distinct', () => {
    const action = TIER_FEATURES.find((r) => r.id === 'ci-action')!;
    const staged = TIER_FEATURES.find((r) => r.id === 'ci-staged')!;
    const pr = TIER_FEATURES.find((r) => r.id === 'ci-pr')!;

    expect(action.values).toEqual({
      payg: 'One credit per completed scan',
      enterprise: 'Unlimited',
    });
    expect(staged.values).toEqual({ payg: false, enterprise: true });
    expect(pr.values.payg).toBe(false);
    expect(pr.values.enterprise).toBe(true);
  });

  it('includes reports, policies, executive reporting, and evidence with Credits', () => {
    for (const id of ['ci-diff', 'ci-formats', 'ci-policy']) {
      expect(TIER_FEATURES.find((row) => row.id === id)?.values.payg).toBe(true);
    }
    expect(TIER_FEATURES.find((row) => row.id === 'rep-exec')?.values.payg)
      .toBe('Included in the scan credit');
    expect(TIER_FEATURES.find((row) => row.id === 'comp-evidence')?.values.payg)
      .toBe('Included in the scan credit');
  });

  it('distinguishes inline dashboard upload from standalone upload billing', () => {
    expect(TIER_FEATURES.find((row) => row.id === 'rep-upload-scan')?.values).toEqual({
      payg: 'Included in the scan credit',
      enterprise: 'Included',
    });
    expect(TIER_FEATURES.find((row) => row.id === 'rep-upload-standalone')?.values).toEqual({
      payg: 'One credit',
      enterprise: 'Included',
    });
  });

  it('gates offline scanning to Enterprise and requires deployment controls for no egress', () => {
    const offline = TIER_FEATURES.find((row) => row.id === 'air-offline')!;
    const noEgress = TIER_FEATURES.find((row) => row.id === 'air-no-telemetry')!;

    expect(offline.values).toEqual({ payg: false, enterprise: true });
    expect(offline.hint).toContain('revocation refresh');
    expect(noEgress.label).toBe('True no-egress operation');
    expect(noEgress.values).toEqual({ payg: false, enterprise: 'Deployment-enforced' });
    expect(noEgress.hint).toContain('runner, container, or network boundary');
  });

  it('uses current customer plan names in labels and customer-facing values', () => {
    const publicCopy = TIER_FEATURES.map((row) => [row.label, row.hint, ...Object.values(row.values)])
      .flat()
      .filter(Boolean)
      .join('\n');

    expect(publicCopy).not.toMatch(/Pay-as-you-Go|\bPAYG\b|Community|\bBasic\b|\bPRO\b/);
    expect(publicCopy).not.toMatch(/Slack|Jira|webhook/i);
  });
});
