// Plan 2 Inc 4 Task 4.2 — pure deriveDrift helper.
//
// Given a flat list of `PolicyResult` rows (the union of every repo's recent
// evaluations), surface the *most recent* policy_hash change for each
// repository within a lookback window. The drift drawer renders these entries;
// when either side of the change is missing a YAML body, the entry is marked
// `degraded=true` so the UI can fall back to a hash-only render.
//
// Zero React, zero browser APIs — fully testable in jsdom / node.

import type { PolicyResult } from './types';

/** A single hash-change event surfaced by `deriveDrift`. */
export interface PolicyDriftEntry {
  repository: string;
  previous_hash: string;
  current_hash: string;
  previous_evaluated_at: string;
  current_evaluated_at: string;
  previous_body?: string;
  current_body?: string;
  /** True when either previous_body or current_body is missing. */
  degraded: boolean;
}

export interface DeriveDriftOptions {
  /**
   * Only surface hash changes whose `current_evaluated_at` is within this
   * many milliseconds of `now`. Defaults to 30 days.
   */
  lookbackMs?: number;
  /** Clock injection point for deterministic tests. */
  now?: Date;
}

const DEFAULT_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Group `results` by repository, sort each repo's evaluations chronologically,
 * and return the most recent hash change per repo (subject to `lookbackMs`).
 */
export function deriveDrift(
  results: ReadonlyArray<PolicyResult>,
  options: DeriveDriftOptions = {},
): PolicyDriftEntry[] {
  const lookbackMs = options.lookbackMs ?? DEFAULT_LOOKBACK_MS;
  const nowMs = (options.now ?? new Date()).getTime();

  const byRepo = new Map<string, PolicyResult[]>();
  for (const r of results) {
    const list = byRepo.get(r.repository);
    if (list) {
      list.push(r);
    } else {
      byRepo.set(r.repository, [r]);
    }
  }

  const out: PolicyDriftEntry[] = [];
  for (const [repository, series] of byRepo) {
    const sorted = [...series].sort(
      (a, b) => new Date(a.evaluated_at).getTime() - new Date(b.evaluated_at).getTime(),
    );

    // Walk from newest → oldest and grab the first index where hash differs
    // from its predecessor. That is the *most recent* hash change.
    let changeIdx = -1;
    for (let i = sorted.length - 1; i > 0; i -= 1) {
      if (sorted[i].policy_hash !== sorted[i - 1].policy_hash) {
        changeIdx = i;
        break;
      }
    }
    if (changeIdx === -1) {
      continue;
    }

    const curr = sorted[changeIdx];
    const prev = sorted[changeIdx - 1];

    const currMs = new Date(curr.evaluated_at).getTime();
    if (nowMs - currMs > lookbackMs) {
      continue;
    }

    out.push({
      repository,
      previous_hash: prev.policy_hash,
      current_hash: curr.policy_hash,
      previous_evaluated_at: prev.evaluated_at,
      current_evaluated_at: curr.evaluated_at,
      previous_body: prev.policy_body,
      current_body: curr.policy_body,
      // Degraded == one side has a body and the other doesn't, so the source
      // diff view is incomplete and the drawer must fall back to hash-only.
      // When BOTH bodies are missing there is no source view to render either
      // way (legacy API), so we treat that as the standard hash-only case.
      degraded: Boolean(prev.policy_body) !== Boolean(curr.policy_body),
    });
  }

  // Stable order: newest current_evaluated_at first.
  out.sort(
    (a, b) =>
      new Date(b.current_evaluated_at).getTime() - new Date(a.current_evaluated_at).getTime(),
  );
  return out;
}
