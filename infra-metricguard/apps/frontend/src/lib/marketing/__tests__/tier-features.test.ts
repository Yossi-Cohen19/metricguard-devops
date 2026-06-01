import { describe, it, expect } from 'vitest';
import {
  TIER_FEATURES,
  TIER_GROUPS,
  TIERS,
  type TierKey,
  type TierFeatureRow,
} from '../tier-features';

describe('tier-features data layer', () => {
  it('exposes exactly three tiers in fixed column order', () => {
    expect(TIERS).toEqual(['payg', 'enterprise', 'oss']);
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
});
