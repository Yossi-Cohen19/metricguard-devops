import type { PolicyResult, PolicyViolation } from './types';

export const DEFAULT_VISIBLE_POLICY_REPOS = 10;
export const DEFAULT_POLICY_HISTORY_LIMIT = 20;
export const REDACTED_REPOSITORY_LABEL = 'Redacted repository';

export interface CollapsedPolicyHistoryEntry {
  result: PolicyResult;
  count: number;
}

export interface PolicyHistoryGroup {
  repository: string;
  repositoryLabel: string;
  latest: PolicyResult;
  totalResults: number;
  shownResults: number;
  entries: CollapsedPolicyHistoryEntry[];
}

export interface GroupPolicyHistoryOptions {
  historyLimit?: number;
}

function repositoryKey(repository: string | null | undefined): string {
  const trimmed = repository?.trim() ?? '';
  if (trimmed === '' || trimmed.toLowerCase() === 'redacted') return 'redacted';
  return trimmed;
}

export function displayRepositoryLabel(repository: string | null | undefined): string {
  return repositoryKey(repository) === 'redacted'
    ? REDACTED_REPOSITORY_LABEL
    : repository!.trim();
}

function violationIdentity(violation: PolicyViolation) {
  return {
    rule: violation.rule ?? '',
    message: violation.message ?? '',
    threshold: violation.threshold ?? '',
    actual: violation.actual ?? '',
    scope: violation.scope ?? '',
    findingCount: violation.finding_ids?.length ?? 0,
  };
}

function resultIdentity(result: PolicyResult): string {
  return JSON.stringify({
    passed: result.passed,
    policyHash: result.policy_hash ?? '',
    violations: (result.violations ?? []).map(violationIdentity),
  });
}

function collapseConsecutive(results: PolicyResult[]): CollapsedPolicyHistoryEntry[] {
  const out: CollapsedPolicyHistoryEntry[] = [];
  for (const result of results) {
    const previous = out[out.length - 1];
    if (previous && resultIdentity(previous.result) === resultIdentity(result)) {
      previous.count += 1;
    } else {
      out.push({ result, count: 1 });
    }
  }
  return out;
}

export function countViolationFindings(result: PolicyResult): number {
  return (result.violations ?? []).reduce((sum, violation) => (
    sum + (violation.finding_ids?.length ?? 0)
  ), 0);
}

export function summarizePolicyResult(result: PolicyResult): string {
  const violations = result.violations ?? [];
  if (violations.length === 0) return 'No policy violations';

  const rule = violations[0]?.rule || 'policy rule';
  const ruleLabel = violations.length === 1 ? rule : `${rule} +${violations.length - 1}`;
  const findingCount = countViolationFindings(result);
  if (findingCount > 0) {
    return `${ruleLabel} · ${findingCount} related finding${findingCount === 1 ? '' : 's'}`;
  }
  return `${ruleLabel} · ${violations.length} violation${violations.length === 1 ? '' : 's'}`;
}

export function groupPolicyHistory(
  results: ReadonlyArray<PolicyResult>,
  options: GroupPolicyHistoryOptions = {},
): PolicyHistoryGroup[] {
  const historyLimit = options.historyLimit ?? DEFAULT_POLICY_HISTORY_LIMIT;
  const byRepo = new Map<string, PolicyResult[]>();

  for (const result of results) {
    const key = repositoryKey(result.repository);
    const bucket = byRepo.get(key) ?? [];
    bucket.push(result);
    byRepo.set(key, bucket);
  }

  return Array.from(byRepo.entries())
    .map(([repository, rows]) => {
      const sorted = [...rows].sort(
        (a, b) => new Date(b.evaluated_at).getTime() - new Date(a.evaluated_at).getTime(),
      );
      const limited = sorted.slice(0, historyLimit);
      return {
        repository,
        repositoryLabel: displayRepositoryLabel(repository),
        latest: sorted[0]!,
        totalResults: sorted.length,
        shownResults: limited.length,
        entries: collapseConsecutive(limited),
      };
    })
    .sort(
      (a, b) => new Date(b.latest.evaluated_at).getTime() - new Date(a.latest.evaluated_at).getTime(),
    );
}
