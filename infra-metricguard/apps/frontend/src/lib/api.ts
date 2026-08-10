// ============================================================================
// MetricGuard API Client — Server-side fetch helpers
// ============================================================================
// Every API call in this module runs in Next.js Server Components / Server
// Actions / Route Handlers. The license key is stored server-side in the
// Clerk organisation's publicMetadata (set by an admin in Settings) and
// MetricGuard's Go API only ever sees it via the server-side X-License-Key
// header set here.
//
// The key IS delivered to the browser inside the React Server Component
// payload for one specific surface: the Settings page's LicenseKeyManager.
// That component intentionally needs the value to power the
// Reveal / Copy / Regenerate flows (the admin needs to copy the key into
// their CI secrets). The key reaches the browser there because the admin
// is already authenticated to the org and the key is masked by default;
// it is NOT logged, NOT cached client-side, and NOT exposed to non-Settings
// surfaces.
// ============================================================================

// NOTE: This file is imported by both Server and Client Components.
// Server-only helpers (auth/unstable_cache/revalidateTag) live in
// @/lib/api-server — keep this module free of next/cache + Clerk
// server-SDK imports so client bundles don't leak them.

// Type-only import for FindingSummary / FindingDetail's `lcfl_status`
// field. Runtime LCFL types/constants live in the client-safe
// `@/lib/lcfl-types` module; a type-only import keeps this file free of
// runtime deps, matching the client-safe split documented above.
import type { LcflStatus } from "@/lib/lcfl-types";
import type { EstimateSource, OrgScaleProfile } from "@/lib/impact-methodology";

// Client-safe: a pure function reading the server-only ADMIN_API_SECRET env
// var (no Clerk / next/cache deps). The admin fetchers below are only invoked
// from Server Components, and the non-NEXT_PUBLIC secret is never inlined into
// a client bundle — so this keeps the client-bundle-clean contract above.
import { adminApiHeaders } from "@/lib/admin-headers";
import { metricguardApiUrl } from "@/lib/api-url";
import {
  FINDING_IDS_MUTATE_CHUNK_SIZE,
  FINDING_IDS_READ_CHUNK_SIZE,
  WAF_QUERY_STRING_SAFE_MAX_BYTES,
  WAF_REQUEST_BODY_SAFE_MAX_BYTES,
  chunkArray,
  jsonBodyByteLength,
  queryStringByteLength,
} from "@/lib/waf-envelope";

const API_URL = metricguardApiUrl();
const DEFAULT_FINDINGS_LIMIT = 200;
const MAX_FINDINGS_LIMIT = 1000;

interface ApiOptions {
  method?: string;
  body?: unknown;
  licenseKey: string;
}

export class ApiResponseError extends Error {
  readonly status: number;
  readonly path: string;

  constructor(path: string, status: number, message: string) {
    super(message);
    this.name = "ApiResponseError";
    this.status = status;
    this.path = path;
  }
}

export class WafEnvelopeError extends Error {
  readonly kind: "query" | "body";
  readonly bytes: number;
  readonly maxBytes: number;

  constructor(kind: "query" | "body", bytes: number, maxBytes: number) {
    super(`${kind} envelope ${bytes} bytes exceeds safe ${maxBytes} byte client limit`);
    this.name = "WafEnvelopeError";
    this.kind = kind;
    this.bytes = bytes;
    this.maxBytes = maxBytes;
  }
}

export class BulkUpdateFindingsChunkError extends Error {
  readonly updated: number;
  readonly committedIds: string[];
  readonly failedIds: string[];
  readonly failedChunkIndex: number;

  constructor(args: {
    updated: number;
    committedIds: string[];
    failedIds: string[];
    failedChunkIndex: number;
    message: string;
  }) {
    super(args.message);
    this.name = "BulkUpdateFindingsChunkError";
    this.updated = args.updated;
    this.committedIds = args.committedIds;
    this.failedIds = args.failedIds;
    this.failedChunkIndex = args.failedChunkIndex;
  }
}

async function apiCall<T>(path: string, opts: ApiOptions): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: opts.method || "GET",
    headers: {
      "Content-Type": "application/json",
      "X-License-Key": opts.licenseKey,
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    cache: "no-store",
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiResponseError(path, res.status, err.error || `API error: ${res.status}`);
  }

  return res.json();
}

// Server-only helpers (getOrgLicenseKey, invalidateOrgLicenseKey,
// LICENSE_KEY_CACHE_TAG, fetchLicenseKeyFromClerk) moved to
// @/lib/api-server. Server callers import them directly from there.

// --- Typed API methods ---

// rank=80: LicenseValidation + SARIFSummary types removed — zero callers
// across src/ and the only return-type references were the dead
// validateLicense / fetchFindings exports below, also deleted.

export interface FindingSummary {
  id: string;
  rule_id: string;
  severity: string;
  message: string;
  repository: string;
  file_path: string;
  start_line?: number;
  end_line?: number;
  code_snippet?: string;
  confidence: number;
  estimated_monthly_cost: number;
  // Monetary availability is independent from series/cardinality. False is
  // the only stated-cost state (including a real $0); true means the producer
  // deliberately withheld the estimate; null means historical/unknown.
  cost_withheld?: boolean | null;
  status: string;
  owner: string;
  fingerprint: string;
  label_name?: string;
  metric_name?: string;
  // Explicit null = the scanner WITHHELD the series estimate (the API emits
  // the key as JSON null); a number (including 0) is a stated estimate.
  metric_cardinality?: number | null;
  assumed_cardinality?: number | null;
  impact_cardinality_archetype?: string;
  impact_assumption_source?: string;
  impact_cardinality_source?: string;
  impact_platform?: string;
  impact_unit_price_usd?: number;
  impact_pricing_source?: string;
  impact_pricing_model?: string;
  category: string;
  created_at: string;
  // R904 enrichment fields
  confidence_score?: number;
  fix_priority_score?: number;
  fix_effort?: string;
  estimated_fix_minutes?: number;
  false_positive_risk?: string;
  cluster_id?: string;
  cluster_size?: number;
  cardinality_archetype?: string;
  // R934 SSA evidence denorm — populated when the engine emitted SSA evidence.
  // Surfaces the SSA chip + 2px --mg-danger left border on the list row without
  // a per-row /findings/[id] fetch. See spec 2026-05-31 §4.2(b).
  classification?: string;
  ssa_sink?: string;
  matched_gate?: string;
  cardinality_class?: string;
  engine_confidence?: string;
  engine_name?: string;
  engine_version?: string;
  why_risky?: string;
  taint_path?: string[];
  evidence?: {
    ssa_trace?: string[];
    dfa_reasoning?: string[];
    archetype_rationale?: string;
    [key: string]: unknown;
  };
  // Wave-2 LCFL sidecar fields (Sprint 2.1) — mirror the Go Finding
  // struct + the CHECK constraint in 023_lcfl_finding_fields.sql.
  // Absent on pre-Wave-2 uploads (NULL in DB → omitted from JSON).
  observed_cardinality?: number;
  observed_window?: string;
  observed_provider?: string;
  lcfl_status?: LcflStatus;
  display_estimate_source?: EstimateSource;
  display_cardinality?: number | null;
  display_cardinality_source?: string;
  display_source_label?: string;
  display_cost_basis?: string;
}

export type ReportParseState = "clean" | "findings" | "needs_attention";

export interface RecentReportMemoryLimitedModule {
  module: string;
  packages_completed: number;
  packages_total: number;
  message: string;
}

export interface RecentReportScanHealth {
  coverage_degraded: true;
  memory_limited_modules?: RecentReportMemoryLimitedModule[];
}

export interface RecentReportSummary {
  id: string;
  repository?: string;
  commit_sha?: string;
  branch?: string;
  received_at: string;
  finding_count: number;
  parse_state: ReportParseState;
  scan_health?: RecentReportScanHealth;
}

interface RecentReportsResponse {
  reports: RecentReportSummary[];
}

// Wave-2 LCFL classifier hint + Wave-3 provider types are defined in the
// client-safe module `@/lib/lcfl-types` (Codex Gate A BLOCK#3 fix:
// importing a runtime const from this file dragged server-only deps into
// the client bundle). Re-exported here so existing import paths keep
// working for consumers that already import from `@/lib/api`.
export type {
  LcflStatus,
  LcflProvider,
  LcflProviderConfig,
  LcflProviderUpdate,
} from "@/lib/lcfl-types";
export { LCFL_STATUS_META, LCFL_PROVIDERS } from "@/lib/lcfl-types";

export interface DFATrace {
  states: string[];
  transitions: { from: string; to: string; trigger: string }[];
}

export interface FindingDetail {
  id: string;
  report_id: string;
  org_id: string;
  rule_id: string;
  severity: string;
  message: string;
  repository: string;
  file_path: string;
  start_line: number;
  end_line: number;
  confidence: number;
  is_true_positive: boolean | null;
  engine_name: string;
  engine_version: string;
  engine_commit?: string;
  dfa_trace: DFATrace | null;
  code_snippet?: string;
  code_before: string[];
  code_after: string[];
  remediation_hint: string;
  estimated_monthly_cost: number;
  cost_withheld?: boolean | null;
  // Explicit null = the scanner WITHHELD the series estimate; a number
  // (including 0) is a stated estimate.
  metric_cardinality: number | null;
  assumed_cardinality?: number | null;
  impact_cardinality_archetype?: string;
  impact_assumption_source?: string;
  impact_cardinality_source?: string;
  impact_platform?: string;
  impact_unit_price_usd?: number;
  impact_pricing_source?: string;
  impact_pricing_model?: string;
  impact_risk_description?: string;
  status: string;
  jira_issue_key: string;
  fingerprint: string;
  owner: string;
  label_name: string;
  metric_name: string;
  scan_tier: string;
  category: string;
  created_at: string;
  resolved_at: string | null;
  // R904 enrichment fields
  scan_id?: string;
  content_hash?: string;
  confidence_score?: number;
  fix_priority_score?: number;
  fix_effort?: string;
  estimated_fix_minutes?: number;
  false_positive_risk?: string;
  cluster_id?: string;
  cluster_size?: number;
  cardinality_archetype?: string;
  why_risky?: string;
  evidence?: {
    ssa_trace?: string[];
    dfa_reasoning?: string[];
    archetype_rationale?: string;
    // The scanner-emitted structured evidence blob may carry additional keys
    // (e.g. ssa.sink, validation source). Tolerate them rather than dropping.
    [key: string]: unknown;
  };
  // D2.4: Sprint-12 evidence + final classification carried SARIF -> API ->
  // dashboard. All optional; absent when the engine had nothing to emit.
  classification?: string;
  ssa_sink?: string;
  matched_gate?: string;
  api_hint?: string;
  cardinality_class?: string;
  engine_confidence?: string;
  taint_path?: string[];
  label_or_tag_name?: string;
  delta_vs_previous?: {
    new_findings: number;
    resolved_findings: number;
    net_cost_delta: number;
  };
  // Wave-2 LCFL sidecar fields (Sprint 2.1) — same shape as
  // FindingSummary for parity. Absent on pre-Wave-2 uploads.
  observed_cardinality?: number;
  observed_window?: string;
  observed_provider?: string;
  lcfl_status?: LcflStatus;
  display_estimate_source?: EstimateSource;
  display_cardinality?: number | null;
  display_cardinality_source?: string;
  display_source_label?: string;
  display_cost_basis?: string;
}

export type { EstimateSource, OrgScaleProfile };

export interface OrgSettings {
  scale_profile: OrgScaleProfile;
  updated_at?: string;
  updated_by?: string;
}

export interface FinOpsOverview {
  total_estimated_cost: number;
  potential_savings: number;
  resolved_savings: number;
  open_findings_count: number;
  resolved_findings_count: number;
  suppressed_count: number;
  // Both populations are excluded from the numeric open-cost subtotal.
  open_cost_withheld_count: number;
  open_cost_unknown_count: number;
  total_scans: number;
  team_count: number;
  policy_pass_rate: number;
  baseline_coverage: number;
}

export interface TimelinePoint {
  date: string;
  total_cost: number;
  open_findings: number;
  open_cost_withheld_count?: number;
  open_cost_unknown_count?: number;
  resolved_findings: number;
  suppressed_count: number;
}

export interface TeamSummary {
  name: string;
  display_name: string;
  total_findings: number;
  critical_count: number;
  high_count: number;
  estimated_cost: number;
  cost_withheld_count?: number;
  cost_unknown_count?: number;
  top_repository: string;
}

export interface RepositoryCost {
  repository: string;
  total_cost: number;
  cost_withheld_count?: number;
  cost_unknown_count?: number;
  finding_count: number;
  critical_count: number;
  high_count: number;
}

// rank=80: CardinalityHotspot type removed — only the dead fetchHotspots
// export referenced it; both deleted.

// Plan 2 Inc 4 Task 4.1 — canonical Policy types live in `./policies/types`
// so the violation drilldown drawer + policy-as-code preview panel share one
// source of truth with this API client. Re-exported here for backwards
// compatibility with every existing `import { PolicyResult } from '@/lib/api'`.
import type { PolicyResult, PolicyViolation } from './policies/types';
export type { PolicyResult, PolicyViolation };

// Plan 4 Phase 2 Task 8.9 — re-export the WallOfFame row shape so callers
// (RSC pages, tests) can import it from the same module as the fetcher.
import type { ResolvedTeam } from './teams/resolved';
export type { ResolvedTeam };

// --- Findings ---

interface FetchFindingsListParams {
  severity?: string;
  status?: string;
  owner?: string;
  repository?: string;
  finding_ids?: string[];
  suppressed?: boolean;
  // Plan 2 Inc 3 Task 3.3 — Teams detail drawer asks for top-cost findings.
  // `sort` is whitelisted server-side ("cost" is the only accepted value
  // today); `limit` lets the drawer ask for just the top N. Additive — every
  // existing caller compiles unchanged.
  sort?: "cost";
  limit?: number;
  offset?: number;
  allPages?: boolean;
}

function createdAtMs(finding: FindingSummary): number {
  const parsed = Date.parse(finding.created_at);
  return Number.isFinite(parsed) ? parsed : 0;
}

function sortFindingsLikeListHandler(
  findings: FindingSummary[],
  params?: FetchFindingsListParams,
): FindingSummary[] {
  return [...findings].sort((a, b) => {
    if (params?.sort === "cost") {
      const aCost = typeof a.estimated_monthly_cost === "number"
        ? a.estimated_monthly_cost
        : Number.NEGATIVE_INFINITY;
      const bCost = typeof b.estimated_monthly_cost === "number"
        ? b.estimated_monthly_cost
        : Number.NEGATIVE_INFINITY;
      if (aCost !== bCost) return bCost - aCost;
    }
    return createdAtMs(b) - createdAtMs(a);
  });
}

function sliceFindingsLikeListHandler(
  findings: FindingSummary[],
  params?: FetchFindingsListParams,
): FindingSummary[] {
  if (params?.allPages) return findings;
  const offset = params?.offset ?? 0;
  const requestedLimit = typeof params?.limit === "number" && params.limit > 0
    ? params.limit
    : DEFAULT_FINDINGS_LIMIT;
  const limit = Math.min(requestedLimit, MAX_FINDINGS_LIMIT);
  return findings.slice(offset, offset + limit);
}

export async function fetchFindingsList(
  licenseKey: string,
  params?: FetchFindingsListParams,
): Promise<FindingSummary[]> {
  const buildQuery = (opts: {
    offset?: number;
    findingIds?: string[];
    forceAllPagesLimit?: boolean;
  } = {}) => {
    const query = new URLSearchParams();
    if (params?.severity) query.set("severity", params.severity);
    if (params?.status) query.set("status", params.status);
    if (params?.owner) query.set("owner", params.owner);
    if (params?.repository) query.set("repository", params.repository);
    const findingIds = opts.findingIds ?? params?.finding_ids;
    if (findingIds?.length) query.set("finding_ids", findingIds.join(","));
    if (params?.suppressed) query.set("suppressed", "true");
    if (params?.sort) query.set("sort", params.sort);
    const limit = (params?.allPages || opts.forceAllPagesLimit)
      ? (params?.limit ?? MAX_FINDINGS_LIMIT)
      : params?.limit;
    if (limit) query.set("limit", String(limit));
    const requestedOffset = opts.offset ?? params?.offset;
    if (requestedOffset) query.set("offset", String(requestedOffset));
    return query.toString();
  };
  // The List handler returns a paginated wrapper
  // `{ findings: [...], total, limit, offset }` (see api/internal/handler/
  // findings.go:163). Every consumer here expects a bare array, so unwrap
  // here once instead of in 6 component sites. Defensive — falls back to []
  // if the backend ever returns an unexpected shape so that downstream
  // iteration (`[...findings].sort(...)`, `findings.filter(...)`) cannot
  // throw `TypeError: a is not iterable` and trip the dashboard error
  // boundary. Root cause of the 2026-06-01 /findings outage.
  type FindingsEnvelope = {
    findings?: FindingSummary[];
    total?: number;
    limit?: number;
    offset?: number;
  };
  const fetchPage = async (opts: {
    offset?: number;
    findingIds?: string[];
    forceAllPagesLimit?: boolean;
  } = {}): Promise<FindingsEnvelope | FindingSummary[]> => {
    const qs = buildQuery(opts);
    const qsBytes = queryStringByteLength(qs);
    if (qsBytes > WAF_QUERY_STRING_SAFE_MAX_BYTES) {
      throw new WafEnvelopeError("query", qsBytes, WAF_QUERY_STRING_SAFE_MAX_BYTES);
    }
    return apiCall<FindingsEnvelope | FindingSummary[]>(
      `/api/v1/findings${qs ? `?${qs}` : ""}`,
      { licenseKey },
    );
  };

  const fetchAllPages = async (
    findingIds?: string[],
    startOffset = params?.offset ?? 0,
  ): Promise<FindingSummary[]> => {
    const out: FindingSummary[] = [];
    let offset = startOffset;
    for (let guard = 0; guard < 100; guard += 1) {
      const res = await fetchPage({
        offset,
        findingIds,
        forceAllPagesLimit: true,
      });
      if (Array.isArray(res)) return offset === startOffset ? res : out;
      const page = Array.isArray(res?.findings) ? res.findings : [];
      out.push(...page);
      const total = typeof res?.total === "number" ? res.total : out.length;
      const limit = typeof res?.limit === "number" && res.limit > 0 ? res.limit : page.length;
      if (page.length === 0 || out.length >= total || limit === 0) break;
      offset = (typeof res?.offset === "number" ? res.offset : offset) + limit;
    }
    return out;
  };

  const requestedFindingIds = params?.finding_ids ?? [];
  if (requestedFindingIds.length > FINDING_IDS_READ_CHUNK_SIZE) {
    const byId = new Map<string, FindingSummary>();
    for (const chunk of chunkArray(requestedFindingIds, FINDING_IDS_READ_CHUNK_SIZE)) {
      for (const finding of await fetchAllPages(chunk, 0)) {
        byId.set(finding.id, finding);
      }
    }
    const merged = sortFindingsLikeListHandler([...byId.values()], params);
    return sliceFindingsLikeListHandler(merged, params);
  }

  if (!params?.allPages) {
    const res = await fetchPage();
    if (Array.isArray(res)) return res;
    return Array.isArray(res?.findings) ? res.findings : [];
  }

  return fetchAllPages();
}

export async function fetchFindingDetail(licenseKey: string, id: string): Promise<FindingDetail> {
  return apiCall(`/api/v1/findings/${id}`, { licenseKey });
}

export async function fetchRecentReports(licenseKey: string): Promise<RecentReportSummary[]> {
  const response = await apiCall<RecentReportsResponse>(
    "/api/v1/findings/recent-reports",
    { licenseKey },
  );
  return Array.isArray(response.reports) ? response.reports : [];
}

export async function fetchOverview(licenseKey: string): Promise<FinOpsOverview> {
  return apiCall("/api/v1/findings/overview", { licenseKey });
}

export async function fetchOrgSettings(licenseKey: string): Promise<OrgSettings> {
  return apiCall("/api/v1/org/settings", { licenseKey });
}

export async function fetchTimeline(licenseKey: string, days: number = 30): Promise<TimelinePoint[]> {
  return apiCall(`/api/v1/findings/timeline?days=${days}`, { licenseKey });
}

export async function fetchByOwner(licenseKey: string): Promise<TeamSummary[]> {
  return apiCall("/api/v1/findings/by-owner", { licenseKey });
}

// Plan 4 Phase 2 Task 8.5 — period-aware snapshot for the /teams page's
// week-over-week DeltaChip strip. `atIso` is RFC3339; passed through the
// `?at=` query param so the Go handler filters rows to those that existed and
// were still unresolved at that moment.
export async function fetchByOwnerAt(licenseKey: string, atIso: string): Promise<TeamSummary[]> {
  return apiCall(`/api/v1/findings/by-owner?at=${encodeURIComponent(atIso)}`, { licenseKey });
}

// Plan 4 Phase 2 Task 8.7 — per-owner 4-week cost trend for the
// /teams PodiumSparkline strip. Backend at GET /api/v1/findings/by-owner/trend
// returns `{series: [{owner, points: [{week_start, cost}, ...]}]}`.
//
// Owners omitted → all org owners returned (Go handler default). Empty owners
// array also omits the param (no `owners=` in the URL) so the handler treats
// it the same as "give me everything".
//
// weeks bound: backend clamps at 26 and rejects non-numeric with a 400
// "invalid weeks" envelope; the helper surfaces that as a thrown Error from
// apiCall().
export interface OwnerTrendPoint {
  week_start: string;
  cost: number;
  finding_count?: number;
  cost_withheld_count?: number;
  cost_unknown_count?: number;
}
export interface OwnerTrendSeries {
  owner: string;
  points: OwnerTrendPoint[];
}
export interface OwnerTrendResponse {
  series: OwnerTrendSeries[];
}
export interface OwnerTrendQuery {
  weeks: number;
  owners?: string[];
}
export async function fetchOwnerTrend(
  licenseKey: string,
  q: OwnerTrendQuery,
): Promise<OwnerTrendResponse> {
  const params = new URLSearchParams();
  params.set('weeks', String(q.weeks));
  if (q.owners && q.owners.length > 0) {
    // Comma-join then encodeURIComponent — matches the Go handler's
    // strings.Split(",") on the receiving end.
    params.set('owners', q.owners.join(','));
  }
  return apiCall(`/api/v1/findings/by-owner/trend?${params.toString()}`, { licenseKey });
}

// Plan 4 Phase 2 Task 8.9 — resolved finding count + prior modeled monthly
// estimate per team. Drives the /teams WallOfFame card, replacing
// the deriveResolved(teams) heuristic. Backend at GET
// /api/v1/findings/by-owner/resolved returns an array of
// `ResolvedTeam`-shaped rows ordered by resolved_cost_per_month DESC.
export async function fetchByOwnerResolved(licenseKey: string): Promise<ResolvedTeam[]> {
  return apiCall("/api/v1/findings/by-owner/resolved", { licenseKey });
}

export async function fetchByRepository(licenseKey: string): Promise<RepositoryCost[]> {
  return apiCall("/api/v1/findings/by-repository", { licenseKey });
}

// --- Policies ---

export async function fetchPolicyResults(licenseKey: string): Promise<PolicyResult[]> {
  return apiCall("/api/v1/policies/results", { licenseKey });
}

// --- Bulk ---

async function bulkUpdateFindingsChunk(
  licenseKey: string,
  findingIds: string[],
  status: string,
  reason?: string,
): Promise<{ updated: number }> {
  const body = { finding_ids: findingIds, status, reason };
  const bodyBytes = jsonBodyByteLength(body);
  if (bodyBytes > WAF_REQUEST_BODY_SAFE_MAX_BYTES) {
    throw new WafEnvelopeError("body", bodyBytes, WAF_REQUEST_BODY_SAFE_MAX_BYTES);
  }
  return apiCall("/api/v1/findings/bulk", {
    method: "PATCH",
    body,
    licenseKey,
  });
}

export async function bulkUpdateFindings(
  licenseKey: string,
  findingIds: string[],
  status: string,
  reason?: string,
): Promise<{ updated: number; committedIds: string[] }> {
  if (findingIds.length === 0) {
    return { updated: 0, committedIds: [] };
  }

  let updated = 0;
  const committedIds: string[] = [];
  const chunks = chunkArray(findingIds, FINDING_IDS_MUTATE_CHUNK_SIZE);
  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    try {
      const result = await bulkUpdateFindingsChunk(licenseKey, chunk, status, reason);
      updated += result.updated;
      committedIds.push(...chunk);
    } catch (error) {
      const failedIds = findingIds.slice(committedIds.length);
      const detail = error instanceof Error ? error.message : "upstream bulk update failed";
      throw new BulkUpdateFindingsChunkError({
        updated,
        committedIds,
        failedIds,
        failedChunkIndex: index,
        message: `${committedIds.length} finding IDs were committed before chunk ${index + 1} failed; ${failedIds.length} remain selected for retry. ${detail}`,
      });
    }
  }

  return { updated, committedIds };
}

// --- Admin ---

/**
 * Founder-only Super Admin metrics. Tier counts (tier_enterprise,
 * tier_credits, tier_free_legacy) are GROUP BY licenses.tier on the
 * Go API side — NEVER derived client-side from license-key prefix.
 * Inc 12 Task 12.8 (Plan 4 Phase 3) audited this contract; if a future
 * change adds client-side key→tier inference, the per-org badge on
 * /settings and the Super Admin tier counts can drift. The companion
 * vitest pin at src/lib/__tests__/admin-tier-source.test.ts fails if
 * any inferTierFromKey-style helper is later exported from this module.
 */
export interface AdminMetrics {
  // Core
  total_orgs: number;
  total_scans: number;
  total_users: number; // -1 when Clerk not configured

  // Growth
  new_orgs_7d: number;
  new_orgs_30d: number;

  // Tier breakdown
  tier_enterprise: number;
  tier_credits: number;
  tier_free_legacy: number;
  past_due: number;

  // Revenue
  mrr_usd: number;
  arr_usd: number;
  // "stripe" when mrr/arr are real summed Stripe subscription revenue,
  // "estimated" when they fall back to enterprise_count × Enterprise list price.
  mrr_source: "stripe" | "estimated";
  credit_revenue_all_time_usd: number;
  credit_revenue_30d_usd: number;
  total_credits_purchased: number;

  // Scan engagement
  scans_7d: number;
  scans_30d: number;
  active_orgs_30d: number;
  total_findings: number;
  open_findings: number;
  resolved_findings?: number;
  critical_open: number;

  // Coupons
  total_coupon_redemptions: number;
  credits_granted_by_coupons: number;
  coupon_breakdown: Array<{
    code: string;
    credits_per_use: number;
    redeemed: number;
    active: boolean;
    expires_at: string;
    expired: boolean;
    credits_granted: number;
  }>;

  // FinOps impact
  total_estimated_waste_usd: number;
  open_cost_withheld_count?: number;
  open_cost_unknown_count?: number;
  total_saved_usd: number;
  resolved_cost_withheld_count?: number;
  resolved_cost_unknown_count?: number;

  // Top 5
  top_orgs: Array<{
    org_id: string;
    tier: string;
    scan_count: number;
    total_cost: number;
    open_findings?: number;
    open_cost_withheld_count?: number;
    open_cost_unknown_count?: number;
  }>;
}

export async function fetchAdminMetrics(userId: string): Promise<AdminMetrics> {
  const res = await fetch(`${API_URL}/api/v1/admin/metrics`, {
    headers: {
      "Content-Type": "application/json",
      ...adminApiHeaders(userId),
    },
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`Admin API error: ${res.status}`);
  }

  return res.json();
}

// --- Admin: deeper views ---

export interface AdminRecentOrg {
  org_id: string;
  org_name: string;
  tier: string;
  credits: number;
  created_at: string;
}

export interface AdminScanError {
  id: string;
  org_id: string;
  repository: string;
  error_type: string;
  error_message: string;
  created_at: string;
}

export interface AdminStripeDrift {
  db_active_enterprise: number;
  stripe_active_subscriptions: number;
  stripe_reachable: boolean;
  drift?: number;
  in_sync?: boolean;
}

export interface AdminOrgDetail {
  license: {
    org_id: string;
    org_name: string;
    tier: string;
    key_masked: string;
    credits: number;
    reserved_credits: number;
    active: boolean;
    legacy_key: boolean;
    payment_status: string;
    scan_count: number;
    expires_at: string;
    created_at: string;
    jwt_expires_at?: string | null;
    stripe_customer_id: string;
  };
  // Lifetime credits consumed (completed reservations); -1 when unknown.
  credits_used: number;
  // Live Stripe subscription state; null when no customer/subscription on file
  // or Stripe is unreachable.
  stripe_subscription: {
    id: string;
    status: string;
    monthly_amount_usd: number;
    current_period_end: number; // unix seconds; 0 if unknown
    cancel_at_period_end: boolean;
  } | null;
  recent_scans: Array<{
    id: string;
    repository: string;
    branch: string;
    commit_sha: string;
    created_at: string;
    finding_count: number;
  }>;
  findings_by_severity: Record<string, number>;
  credit_purchases: Array<{
    credits: number;
    amount_usd: number;
    stripe_checkout_session: string;
    verified: boolean;
    created_at: string;
  }>;
  coupon_redemptions: Array<{
    code: string;
    credits: number;
    redeemed_at: string;
  }>;
  // Credit reservation ledger (P5-ADMIN-006). stuck_pending = pending past expiry.
  reservations: {
    pending: number;
    completed: number;
    expired: number;
    stuck_pending: number;
  };
  // Per-org integration / LCFL providers (P5-ADMIN-009).
  integrations: Array<{
    provider: string;
    is_lcfl: boolean;
    enabled: boolean;
    last_alert_at: string | null;
  }>;
}

async function adminGet<T>(path: string, userId: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { "Content-Type": "application/json", ...adminApiHeaders(userId) },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Admin API error: ${res.status}`);
  return res.json() as Promise<T>;
}

export const fetchAdminRecentOrgs = (userId: string, limit = 10) =>
  adminGet<AdminRecentOrg[]>(`/api/v1/admin/recent-orgs?limit=${limit}`, userId);

export const fetchAdminScanErrors = (userId: string, limit = 20) =>
  adminGet<AdminScanError[]>(`/api/v1/admin/scan-errors?limit=${limit}`, userId);

export const fetchAdminStripeDrift = (userId: string) =>
  adminGet<AdminStripeDrift>(`/api/v1/admin/stripe-drift`, userId);

// P5-ADMIN-009 (Batch C1): per-provider configured/enabled integration counts.
export interface AdminLcflProvider {
  provider: string;
  is_lcfl: boolean;
  configured: number;
  enabled: number;
}

export const fetchAdminLcflSummary = (userId: string) =>
  adminGet<AdminLcflProvider[]>(`/api/v1/admin/lcfl-summary`, userId);

// P5-ADMIN-007 (Batch C1): Stripe webhook activity (successes only) + drought.
export interface AdminWebhookActivity {
  last_event_at: string | null;
  recent: Array<{ event_id: string; event_type: string; received_at: string }>;
  type_histogram_7d: Array<{ event_type: string; count: number }>;
}

export const fetchAdminWebhookActivity = (userId: string) =>
  adminGet<AdminWebhookActivity>(`/api/v1/admin/webhook-activity`, userId);

// P5-ADMIN-012 (Batch D): the founder mutation audit trail.
export interface AdminAuditEntry {
  id: string;
  action_id: string;
  actor_user_id: string;
  org_id: string;
  action: string;
  reason: string;
  before_state: unknown;
  after_state: unknown;
  created_at: string;
}

export const fetchAdminAuditLog = (
  userId: string,
  params: { orgId?: string; limit?: number } = {},
) => {
  const qs = new URLSearchParams();
  if (params.orgId) qs.set("org_id", params.orgId);
  qs.set("limit", String(params.limit ?? 50));
  return adminGet<AdminAuditEntry[]>(`/api/v1/admin/audit-log?${qs.toString()}`, userId);
};

export const fetchAdminOrgDetail = (userId: string, orgId: string) =>
  adminGet<AdminOrgDetail>(`/api/v1/admin/orgs/${encodeURIComponent(orgId)}`, userId);

// P5-ADMIN-004 (Batch B-2): founder org search/list. Free-text q matches an
// exact org id, an org-name substring, or a license key (server-side by hash);
// tier/filter come from the dashboard KPI card links.
export interface AdminOrgRow {
  org_id: string;
  org_name: string;
  tier: string;
  credits: number;
  payment_status: string;
  active: boolean;
  created_at: string;
}

export const fetchAdminOrgs = (
  userId: string,
  params: { q?: string; tier?: string; filter?: string; limit?: number } = {},
) => {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.tier) qs.set("tier", params.tier);
  if (params.filter) qs.set("filter", params.filter);
  qs.set("limit", String(params.limit ?? 50));
  return adminGet<AdminOrgRow[]>(`/api/v1/admin/orgs?${qs.toString()}`, userId);
};

// rank=80: --- Legacy --- section removed (fetchFindings + SARIFSummary
// had zero callers).
