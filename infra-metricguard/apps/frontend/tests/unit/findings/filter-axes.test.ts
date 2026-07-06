import { describe, it, expect } from 'vitest';
import {
  FILTER_AXES,
  parseFilters,
  serializeFilters,
  applyFilters,
  type ActiveFilters,
} from '@/lib/findings/filter-axes';
import { WAF_QUERY_STRING_SAFE_MAX_BYTES, queryStringByteLength } from '@/lib/waf-envelope';
import type { FindingSummary } from '@/lib/api';

function f(partial: Partial<FindingSummary>): FindingSummary {
  return {
    id: 'x', rule_id: 'MG-GO-001', severity: 'high', message: '',
    repository: 'r', file_path: 'f', confidence: 0.9,
    estimated_monthly_cost: 0, status: 'open', owner: 'team-a',
    fingerprint: 'fp', category: '', created_at: '2026-05-01',
    ...partial,
  };
}

describe('findings filter axes', () => {
  it('FILTER_AXES enumerates the spec axes', () => {
    expect(FILTER_AXES.map((a) => a.key)).toEqual([
      'severity', 'classification', 'repository', 'owner', 'fix_effort', 'status', 'has_ssa',
      'archetype',
    ]);
  });

  it('parseFilters reads URLSearchParams into ActiveFilters', () => {
    const sp = new URLSearchParams(
      'severity=critical&classification=TRUE_DANGER&owner=payments-team&has_ssa=1',
    );
    const got = parseFilters(sp);
    expect(got.severity).toEqual(['critical']);
    expect(got.classification).toEqual(['TRUE_DANGER']);
    expect(got.owner).toEqual(['payments-team']);
    expect(got.has_ssa).toBe(true);
  });

  it('parseFilters tolerates legacy single-key URLs from the pre-redesign list', () => {
    const sp = new URLSearchParams('severity=high&suppressed=1');
    const got = parseFilters(sp);
    expect(got.severity).toEqual(['high']);
  });

  it('serializeFilters round-trips back through parseFilters', () => {
    const af: ActiveFilters = {
      severity: ['high', 'critical'], classification: ['TRUE_DANGER'],
      repository: ['cortex'], owner: [], fix_effort: [], status: ['open'],
      has_ssa: true, archetype: [],
      // 2026-06-29 e2241b47f added the finding_ids axis for policy drilldown
      // links; hand-built ActiveFilters fixtures must include it.
      finding_ids: [],
    };
    const round = parseFilters(new URLSearchParams(serializeFilters(af)));
    expect(round.severity.sort()).toEqual(['critical', 'high']);
    expect(round.classification).toEqual(['TRUE_DANGER']);
    expect(round.repository).toEqual(['cortex']);
    expect(round.status).toEqual(['open']);
    expect(round.has_ssa).toBe(true);
  });

  it('applyFilters intersects every axis (AND across axes, OR within an axis)', () => {
    const data = [
      f({ id: 'a', severity: 'critical', owner: 'team-a', classification: 'TRUE_DANGER', ssa_sink: 'sink' }),
      f({ id: 'b', severity: 'high',     owner: 'team-a' }),
      f({ id: 'c', severity: 'critical', owner: 'team-b' }),
    ];
    const filtered = applyFilters(data, {
      severity: ['critical'], classification: [], repository: [], owner: ['team-a'],
      fix_effort: [], status: [], has_ssa: false, archetype: [], finding_ids: [],
    });
    expect(filtered.map((x) => x.id)).toEqual(['a']);
  });

  it('has_ssa=true keeps only TRUE_DANGER + non-empty ssa_sink rows', () => {
    const data = [
      f({ id: 'a', classification: 'TRUE_DANGER', ssa_sink: 'sink' }),
      f({ id: 'b', classification: 'TRUE_DANGER', ssa_sink: '' }),
      f({ id: 'c', classification: 'NEEDS_REVIEW', ssa_sink: 'sink' }),
    ];
    const filtered = applyFilters(data, {
      severity: [], classification: [], repository: [], owner: [], fix_effort: [], status: [],
      has_ssa: true, archetype: [], finding_ids: [],
    });
    expect(filtered.map((x) => x.id)).toEqual(['a']);
  });

  it('finding_ids filters to the exact policy drilldown rows', () => {
    const data = [f({ id: 'a' }), f({ id: 'b' }), f({ id: 'c' })];
    const filtered = applyFilters(data, {
      severity: [], classification: [], repository: [], owner: [], fix_effort: [], status: [],
      has_ssa: false, archetype: [], finding_ids: ['b', 'c'],
    });
    expect(filtered.map((x) => x.id)).toEqual(['b', 'c']);
  });

  it('drops oversized finding_ids from serialized browser filters before they exceed the WAF query envelope', () => {
    const qs = serializeFilters({
      ...{
        severity: [], classification: [], repository: ['edge-router'], owner: [], fix_effort: [],
        status: [], has_ssa: false, archetype: [],
      },
      finding_ids: Array.from(
        { length: 100 },
        (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      ),
    });

    expect(qs).not.toContain('finding_ids=');
    expect(queryStringByteLength(qs)).toBeLessThan(WAF_QUERY_STRING_SAFE_MAX_BYTES);
  });
});
