"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import {
  CheckCircle2,
  ChevronDown,
  Clock,
  Loader2,
  ShieldAlert,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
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

type ClearChoice = "all" | "30" | "90";

interface PolicyEvaluationHistoryProps {
  results: PolicyResult[];
  canClearHistory?: boolean;
}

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

function countOlderThan(results: PolicyResult[], days: number): number {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  return results.filter((result) => new Date(result.evaluated_at).getTime() < cutoff).length;
}

function clearChoicePayload(choice: ClearChoice) {
  if (choice === "all") return { mode: "all" };
  return { mode: "older_than", older_than_days: Number(choice) };
}

function ClearHistoryDialog({ results }: { results: PolicyResult[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<ClearChoice>("90");
  const [error, setError] = useState<string | null>(null);
  const [isDeleting, setDeleting] = useState(false);
  const [, startTransition] = useTransition();

  const affectedCount = choice === "all" ? results.length : countOlderThan(results, Number(choice));
  const scopeText = choice === "all"
    ? "all policy evaluation history"
    : `policy evaluation history older than ${choice} days`;
  const deleteText = choice === "all"
    ? `${results.length} policy evaluation record${results.length === 1 ? "" : "s"}`
    : `${affectedCount} policy evaluation record${affectedCount === 1 ? "" : "s"} older than ${choice} days`;

  async function clearHistory() {
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch("/api/proxy/policies/results", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(clearChoicePayload(choice)),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Clear failed (${res.status})`);
      }
      setOpen(false);
      startTransition(() => router.refresh());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Clear failed");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-8 gap-2">
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          Clear history...
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[min(92vw,480px)] -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-5 shadow-xl">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-base font-semibold">Clear policy history</Dialog.Title>
              <Dialog.Description className="mt-1 text-sm leading-relaxed text-muted-foreground">
                This deletes {scopeText} for this organization. CI gate results that already ran are
                not retroactively changed.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Close clear history dialog">
                <X aria-hidden="true" className="h-4 w-4" />
              </Button>
            </Dialog.Close>
          </div>

          <div className="mt-4 grid gap-2">
            {[
              { value: "90", label: "Older than 90 days", count: countOlderThan(results, 90) },
              { value: "30", label: "Older than 30 days", count: countOlderThan(results, 30) },
              { value: "all", label: "All history", count: results.length },
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setChoice(option.value as ClearChoice)}
                className={cn(
                  "flex items-center justify-between rounded-md border px-3 py-2 text-left text-sm transition-colors",
                  choice === option.value
                    ? "border-primary bg-primary/5 text-foreground"
                    : "border-border bg-card text-muted-foreground hover:bg-muted/60",
                )}
              >
                <span>{option.label}</span>
                <span className="font-mono text-xs">{option.count}</span>
              </button>
            ))}
          </div>

          <div className="mt-4 rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
            The delete removes {deleteText}. Findings, SARIF reports, and stored policy bodies stay intact.
          </div>

          {error && <p className="mt-3 text-sm text-[var(--mg-danger)]">{error}</p>}

          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Dialog.Close asChild>
              <Button type="button" variant="outline" disabled={isDeleting}>Cancel</Button>
            </Dialog.Close>
            <Button
              type="button"
              variant="destructive"
              onClick={clearHistory}
              disabled={isDeleting || affectedCount === 0}
              className="gap-2"
            >
              {isDeleting && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
              Delete {affectedCount || "0"} record{affectedCount === 1 ? "" : "s"}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function PolicyEvaluationHistory({
  results,
  canClearHistory = false,
}: PolicyEvaluationHistoryProps) {
  const groups = useMemo(() => groupPolicyHistory(results), [results]);
  const [visibleCount, setVisibleCount] = useState(DEFAULT_VISIBLE_POLICY_REPOS);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const visibleGroups = groups.slice(0, visibleCount);
  const expandableRepositories = useMemo(
    () => groups.filter((group) => group.totalResults > 1).map((group) => group.repository),
    [groups],
  );
  const allExpanded = expandableRepositories.length > 0
    && expandableRepositories.every((repository) => expanded.has(repository));

  function toggle(repository: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(repository)) next.delete(repository);
      else next.add(repository);
      return next;
    });
  }

  function toggleAll() {
    setExpanded(() => (allExpanded ? new Set() : new Set(expandableRepositories)));
  }

  if (groups.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No policy evaluations yet — results appear when CI scans run with a policy.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Collapsed by repository. The latest result stays visible; expand a repo to review older gates.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {expandableRepositories.length > 0 && (
            <Button type="button" variant="outline" size="sm" className="h-8" onClick={toggleAll}>
              {allExpanded ? "Collapse all" : "Expand all"}
            </Button>
          )}
          {canClearHistory && <ClearHistoryDialog results={results} />}
        </div>
      </div>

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
