// Plan 4 Phase 2 Task 9.2 — typed PolicyResult fixture for /policies dev render.
//
// Asserts that `getPoliciesFixture()` (from `src/lib/policies/fixtures.ts`)
// returns a typed `PolicyResult[]` that exercises all four Spec 2 §6.2
// surfaces on first paint in dev:
//
//   (a) Drift ribbon       — deriveDrift() must surface ≥1 entry
//                            (two distinct policy_hash values for the same
//                            repository within the default lookback window).
//   (b) Scope × Eval matrix — deriveScopeMatrix() must surface ≥3 distinct
//                            scopes (prod/staging/dev) so the matrix has
//                            real row variety.
//   (c) Policy source panel — ≥1 row must carry a populated `policy_body`
//                            ≥200 characters so the YAML viewer has real
//                            content to render (not the degraded hash-only
//                            view).
//   (d) Violation→Findings  — ≥1 failed evaluation must carry ≥3 violations
//                            with `finding_ids` populated so the bridge
//                            renders a "View N findings" link.
//
// These four assertions match the four §6.2 components mounted by
// `src/app/(dashboard)/policies/page.tsx`.

import { describe, it, expect } from 'vitest';
import { getPoliciesFixture } from '@/lib/policies/fixtures';
import { deriveDrift } from '@/lib/policies/derive-drift';
import { deriveScopeMatrix } from '@/lib/policies/derive-scope-matrix';
import type { PolicyResult } from '@/lib/policies/types';

describe('getPoliciesFixture — Plan 4 Phase 2 Task 9.2', () => {
  const fixture: PolicyResult[] = getPoliciesFixture();

  it('returns a typed array seeded with at least 8 rows', () => {
    expect(Array.isArray(fixture)).toBe(true);
    expect(fixture.length).toBeGreaterThanOrEqual(8);
    for (const r of fixture) {
      expect(typeof r.id).toBe('string');
      expect(typeof r.repository).toBe('string');
      expect(typeof r.policy_hash).toBe('string');
      expect(typeof r.evaluated_at).toBe('string');
      expect(typeof r.passed).toBe('boolean');
      expect(Array.isArray(r.violations)).toBe(true);
    }
  });

  it('(a) drift ribbon — deriveDrift surfaces ≥1 entry within lookback', () => {
    // Pin `now` to the most-recent evaluation so the default 30-day lookback
    // window includes the seeded drift event regardless of wall-clock drift.
    const now = new Date(
      Math.max(...fixture.map((r) => new Date(r.evaluated_at).getTime())),
    );
    const drift = deriveDrift(fixture, { now });
    expect(drift.length).toBeGreaterThanOrEqual(1);
    // payments-ledger is the repo seeded for drift per the Task 9.2 brief.
    expect(drift.some((e) => e.repository.includes('payments-ledger'))).toBe(true);
  });

  it('(b) scope matrix — deriveScopeMatrix exposes ≥3 distinct violation scopes', () => {
    const matrix = deriveScopeMatrix(fixture);
    const scopes = new Set(matrix.rows.map((row) => row.scope));
    // The fixture seeds prod / staging / dev — those three must appear.
    expect(scopes.has('prod')).toBe(true);
    expect(scopes.has('staging')).toBe(true);
    expect(scopes.has('dev')).toBe(true);
  });

  it('(c) policy source panel — ≥1 row carries policy_body ≥200 chars', () => {
    const withBody = fixture.filter(
      (r) => typeof r.policy_body === 'string' && r.policy_body.length >= 200,
    );
    expect(withBody.length).toBeGreaterThanOrEqual(1);
    // policy_body_format must be 'yaml' wherever policy_body is set so the
    // source panel knows how to render it.
    for (const r of withBody) {
      expect(r.policy_body_format).toBe('yaml');
    }
  });

  it('(d) violation→findings bridge — ≥1 failed eval with ≥3 violations carrying finding_ids', () => {
    const failed = fixture.filter((r) => !r.passed);
    expect(failed.length).toBeGreaterThanOrEqual(1);
    const failedWithThreeIds = failed.find(
      (r) =>
        r.violations.filter(
          (v) => Array.isArray(v.finding_ids) && v.finding_ids.length > 0,
        ).length >= 3,
    );
    expect(failedWithThreeIds).toBeDefined();
  });
});
