// Plan 2 Inc 4 Task 4.1 — canonical Policy types shared by the Policies page,
// the violation drilldown drawer, and the policy-as-code preview panel.
//
// The Go API today returns `violations: []any` and only optionally carries the
// raw `policy_body` (added by SaaS-side migration 023/024). Both fields are
// modelled as optional so the frontend degrades gracefully when an older API
// build is in front of us.

export interface PolicyViolation {
  /** Stable rule identifier (e.g. `cost.max_daily_usd`). */
  rule: string;
  /** Human-readable failure message rendered in the UI. */
  message: string;
  /** Threshold the rule enforced (stringified for display). */
  threshold?: string;
  /** Actual measured value at evaluation time (stringified for display). */
  actual?: string;
  /**
   * IDs of findings that triggered this violation. When present, the violation
   * row links into the findings table filtered to exactly these rows. Empty /
   * missing means "no per-finding drilldown" — legacy API rows degrade safely.
   */
  finding_ids?: string[];
  /** Optional scope label (e.g. `repository`, `team`, `global`). */
  scope?: string;
}

export interface PolicyResult {
  id: string;
  report_id: string;
  org_id: string;
  /** sha256 of the evaluated policy YAML at scan time. */
  policy_hash: string;
  passed: boolean;
  violations: PolicyViolation[];
  /** ISO-8601 timestamp of the evaluation. */
  evaluated_at: string;
  repository: string;
  /**
   * Raw policy body the scan was evaluated against. Optional — only present
   * when the SaaS API has the `policy_bodies` table populated. UI consumers
   * must treat absence as "show the hash, hide the source view".
   */
  policy_body?: string;
  /**
   * Format hint for `policy_body`. Today the engine only emits YAML; the field
   * is kept for forward compatibility (HCL / JSON-policy variants).
   */
  policy_body_format?: 'yaml';
}
