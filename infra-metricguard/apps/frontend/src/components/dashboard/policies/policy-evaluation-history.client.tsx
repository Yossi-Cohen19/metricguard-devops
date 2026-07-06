"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, ChevronDown, Clock, ShieldAlert, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ViolationToFindingsBridge } from "@/components/dashboard/policies/violation-to-findings-bridge";
import type { PolicyResult } from "@/lib/policies/types";
import {
  DEFAULT_VISIBLE_POLICY_REPOS,
  groupPolicyHistory,
  summarizePolicyResult,
} from "@/lib/policies/group-history";
import { cn } from "@/lib/utils";

function formatRelativeTime(iso: string, now = Date.now()): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "unknown time";
  const diffSeconds = Math.max(0, Math.round((now - then) / 1000));
  if (diffSeconds < 60) return "just now";
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths}mo ago`;
  return `${Math.floor(diffMonths / 12)}y ago`;
}

function ResultIcon({ passed }: { passed: boolean }) {
  return passed ? (
    <CheckCircle2 aria-hidden="true" className="h-5 w-5 text-[var(--mg-ok)]" />
  ) : (
    <ShieldAlert aria-hidden="true" className="h-5 w-5 text-[var(--mg-danger)]" />
  );
}

function ResultBadge({ passed }: { passed: boolean }) {
  return (
    <Badge variant={passed ? "success" : "destructive"}>
      {passed ? "PASSED" : "FAILED"}
    </Badge>
  );
}

function PolicyViolations({ result }: { result: PolicyResult }) {
  const violations = result.violations || [];
  if (violations.length === 0) return null;

  return (
    <div className="mt-3 space-y-2 ml-8">
      {violations.map((violation, i) => (
        <div
          key={`${violation.rule}-${i}`}
          className="rounded border border-[var(--mg-danger)]/10 bg-[var(--mg-danger)]/5 p-2.5 text-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <XCircle
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 text-[var(--mg-danger)]"
              />
              <span className="text-[var(--mg-danger)]">{violation.message}</span>
            </div>
            <ViolationToFindingsBridge
              repository={result.repository}
              violation={violation}
            />
          </div>
          <div className="mt-1 ml-6 flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span>
              Rule: <code className="text-foreground">{violation.rule}</code>
            </span>
            {violation.threshold && (
              <span>
                Limit: <code className="text-foreground">{violation.threshold}</code>
              </span>
            )}
            {violation.actual && (
              <span>
                Actual: <code className="text-[var(--mg-danger)]">{violation.actual}</code>
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export function PolicyEvaluationHistory({ results }: { results: PolicyResult[] }) {
  const groups = useMemo(() => groupPolicyHistory(results), [results]);
  const [visibleCount, setVisibleCount] = useState(DEFAULT_VISIBLE_POLICY_REPOS);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const visibleGroups = groups.slice(0, visibleCount);

  function toggle(repository: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(repository)) next.delete(repository);
      else next.add(repository);
      return next;
    });
  }

  if (groups.length === 0) {
    return <p className="text-sm text-muted-foreground">No policy evaluations yet.</p>;
  }

  return (
    <div className="space-y-3">
      {visibleGroups.map((group) => {
        const isExpanded = expanded.has(group.repository);
        return (
          <div
            key={group.repository}
            className={cn(
              "rounded-lg border p-4",
              group.latest.passed
                ? "border-[var(--mg-ok)]/20 bg-[var(--mg-ok)]/5"
                : "border-[var(--mg-danger)]/20 bg-[var(--mg-danger)]/5",
            )}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <ResultIcon passed={group.latest.passed} />
                <div className="min-w-0">
                  <p className="font-mono text-sm font-medium">{group.repositoryLabel}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {summarizePolicyResult(group.latest)}
                  </p>
                  <div className="mt-1 flex items-center gap-2">
                    <Clock aria-hidden="true" className="h-3 w-3 text-muted-foreground" />
                    <span className="text-xs text-muted-foreground" suppressHydrationWarning>
                      {formatRelativeTime(group.latest.evaluated_at)}
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {group.latest.policy_hash && (
                  <span className="text-[10px] font-mono text-muted-foreground">
                    policy: {group.latest.policy_hash.slice(0, 8)}
                  </span>
                )}
                <ResultBadge passed={group.latest.passed} />
                {group.totalResults > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 px-2 text-xs"
                    aria-expanded={isExpanded}
                    onClick={() => toggle(group.repository)}
                  >
                    History
                    <ChevronDown
                      aria-hidden="true"
                      className={cn("h-3.5 w-3.5 transition-transform", isExpanded && "rotate-180")}
                    />
                  </Button>
                )}
              </div>
            </div>

            <PolicyViolations result={group.latest} />

            {isExpanded && (
              <div className="mt-4 space-y-2 border-t border-border/60 pt-3">
                <p className="text-xs text-muted-foreground">
                  Showing latest {group.shownResults} of {group.totalResults} evaluations
                </p>
                <div className="space-y-2">
                  {group.entries.map((entry) => (
                    <div
                      key={entry.result.id}
                      className="rounded-md border border-border/70 bg-background/40 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ResultBadge passed={entry.result.passed} />
                          {entry.count > 1 && (
                            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                              x{entry.count}
                            </span>
                          )}
                          <span className="text-xs text-muted-foreground">
                            {summarizePolicyResult(entry.result)}
                          </span>
                        </div>
                        <span className="text-xs text-muted-foreground" suppressHydrationWarning>
                          {formatRelativeTime(entry.result.evaluated_at)}
                        </span>
                      </div>
                      <PolicyViolations result={entry.result} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })}

      {groups.length > visibleCount && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setVisibleCount((count) => Math.min(groups.length, count + DEFAULT_VISIBLE_POLICY_REPOS))}
        >
          Show more
        </Button>
      )}
    </div>
  );
}
