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

  // 2026-06-09 — CI/CD automation is Enterprise-only; Credits cannot use
  // the GitHub Action / PR comment surface. Locks in the data-layer
  // representation of that licensing boundary.
  it('GitHub Action and PR comments are gated to Enterprise (Credits = false)', () => {
    const action = TIER_FEATURES.find((r) => r.id === 'ci-action')!;
    const pr = TIER_FEATURES.find((r) => r.id === 'ci-pr')!;
    expect(action.values.payg).toBe(false);
    expect(action.values.enterprise).toBe(true);
    expect(pr.values.payg).toBe(false);
    expect(pr.values.enterprise).toBe(true);
  });

  it('gates offline scanning to Enterprise and requires deployment controls for no egress', () => {
    const offline = TIER_FEATURES.find((row) => row.id === 'air-offline')!;
    const noEgress = TIER_FEATURES.find((row) => row.id === 'air-no-telemetry')!;

    expect(offline.values).toEqual({ payg: false, enterprise: true });
    expect(offline.hint).toContain('revoked-JTI updates');
    expect(noEgress.label).toBe('True no-egress deployment');
    expect(noEgress.values).toEqual({ payg: false, enterprise: 'Deployment-enforced' });
    expect(noEgress.hint).toContain('firewall, container, or runner');
  });
});
