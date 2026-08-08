import { describe, expect, it } from 'vitest';
import type { FindingSummary } from '@/lib/api';
import {
  buildFindingIssues,
  countIssueLines,
  findingIssueKey,
} from '@/lib/findings/issue-groups';

function finding(partial: Partial<FindingSummary>): FindingSummary {
  return {
    id: 'finding-1',
    rule_id: 'MG-STAT-PY-001',
    severity: 'high',
    message: 'Datadog check tag uses a dynamic value.',
    repository: 'DataDog/integrations-extras.git',
    file_path: 'check.py',
    confidence: 0.88,
    estimated_monthly_cost: 100,
    cost_withheld: false,
    status: 'open',
    owner: '@observability',
    fingerprint: 'fp-default',
    category: 'DYNAMIC_LABEL_VALUE',
    created_at: '2026-07-06T10:00:00Z',
    classification: 'NEEDS_REVIEW',
    ...partial,
  };
}

describe('finding issue grouping', () => {
  it('groups one rule/repo/file issue across distinct line fingerprints', () => {
    const rows = [
      finding({
        id: 'line-629',
        start_line: 629,
        fingerprint: 'fp-629',
        estimated_monthly_cost: 10,
      }),
      finding({
        id: 'line-637',
        start_line: 637,
        fingerprint: 'fp-637',
        estimated_monthly_cost: 20,
        created_at: '2026-07-06T10:01:00Z',
      }),
      finding({
        id: 'line-645',
        start_line: 645,
        fingerprint: 'fp-645',
        estimated_monthly_cost: 30,
        severity: 'critical',
        classification: 'TRUE_DANGER',
        created_at: '2026-07-06T10:02:00Z',
      }),
    ];

    const [issue] = buildFindingIssues(rows);

    expect(issue).toBeDefined();
    expect(buildFindingIssues(rows)).toHaveLength(1);
    expect(issue!.issue_key).toBe(findingIssueKey(rows[0]!));
    expect(issue!.issue_line_count).toBe(3);
    expect(countIssueLines([issue!])).toBe(3);
    expect(issue!.issue_finding_ids).toEqual(['line-629', 'line-637', 'line-645']);
    expect(issue!.issue_lines.map((line) => line.start_line)).toEqual([629, 637, 645]);
    expect(issue!.start_line).toBe(645);
    expect(issue!.severity).toBe('critical');
    expect(issue!.classification).toBe('TRUE_DANGER');
    expect(issue!.estimated_monthly_cost).toBe(60);
  });

  it('keeps the issue key independent of fingerprint and line number', () => {
    const a = finding({ id: 'a', start_line: 629, fingerprint: 'fp-a' });
    const b = finding({ id: 'b', start_line: 645, fingerprint: 'fp-b' });

    expect(findingIssueKey(a)).toBe(findingIssueKey(b));
  });

  it('preserves mixed monetary coverage while summing only stated child rows', () => {
    const [issue] = buildFindingIssues([
      finding({ id: 'known', estimated_monthly_cost: 40, cost_withheld: false }),
      finding({ id: 'withheld', estimated_monthly_cost: 900, cost_withheld: true }),
      finding({ id: 'unknown', estimated_monthly_cost: 0, cost_withheld: null }),
    ]);

    expect(issue).toMatchObject({
      estimated_monthly_cost: 40,
      cost_withheld: null,
      cost_known_count: 1,
      cost_withheld_count: 1,
      cost_unknown_count: 1,
    });
  });

  it('does not use stale unavailable cost to choose the representative message', () => {
    const [issue] = buildFindingIssues([
      finding({
        id: 'stale', message: 'stale older row', estimated_monthly_cost: 9999,
        cost_withheld: true, created_at: '2026-07-06T10:00:00Z',
      }),
      finding({
        id: 'latest', message: 'latest unavailable row', estimated_monthly_cost: 0,
        cost_withheld: null, created_at: '2026-07-06T10:01:00Z',
      }),
    ]);
    expect(issue?.message).toBe('latest unavailable row');
  });
});
