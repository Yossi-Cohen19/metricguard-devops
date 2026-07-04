#!/usr/bin/env node
// API-level cross-org isolation probe for the production smoke window.
// Runs with asm-exec-injected license JSON. Writes redacted machine-readable JSON.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const SCRIPT_DIR = path.dirname(__filename);
const ROOT = path.resolve(SCRIPT_DIR, "../../..");
const RUN_STAMP = new Date().toISOString().replace(/[-:.]/g, "").slice(0, 15);
const API_URL = (process.env.MG_RLS_API_URL || process.env.MG_SMOKE_API_URL || "https://staging-api.metricguard.io").replace(/\/$/, "");
const OUT_DIR = path.resolve(
  process.env.MG_RLS_EVIDENCE_DIR ||
    path.join(SCRIPT_DIR, "evidence", `rls_api_${RUN_STAMP}`),
);
const OUT_PATH = path.join(OUT_DIR, "rls_api_cross_org_probe.json");
const PROD_TARGET = API_URL === "https://api.metricguard.io";

function loadSecretJson(raw, label) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(`${label} did not decode as JSON`);
  }
  for (let i = 0; i < 8; i += 1) {
    if (typeof data === "string") data = JSON.parse(data);
    else if (data && typeof data === "object" && "SecretString" in data) data = JSON.parse(data.SecretString);
    else if (data && typeof data === "object" && "Result" in data) data = data.Result;
    else break;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`${label} did not decode to an object`);
  }
  return data;
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`missing required env ${name}`);
  return value;
}

function family(value) {
  if (typeof value !== "string") return typeof value;
  if (value.startsWith("mg_credits_")) return "mg_credits";
  if (value.startsWith("mg_ent_")) return "mg_ent";
  if (value.startsWith("mg_")) return "mg";
  if (value.startsWith("org_")) return "org";
  return "str";
}

function suffix(value, n = 8) {
  return typeof value === "string" && value.length > n ? value.slice(-n) : String(value || "");
}

function evidence(value) {
  return { present: Boolean(value), family: family(value), suffix: suffix(value) };
}

function idEvidence(value, n = 12) {
  return { present: Boolean(value), suffix: suffix(value, n) };
}

function redact(text, secrets) {
  let out = String(text ?? "");
  for (const secret of secrets.filter(Boolean)) out = out.split(secret).join(`<redacted:${family(secret)}:${suffix(secret)}>`);
  return out
    .replace(/mg_(?:credits|ent|basic|pro|trial)_[A-Za-z0-9_-]{12,}/g, "<redacted-license-key>")
    .replace(/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/g, "<redacted-jwt>");
}

async function httpJson(method, url, key) {
  const resp = await fetch(url, {
    method,
    headers: key ? { "X-License-Key": key } : {},
  });
  const text = await resp.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: resp.status, json, text };
}

async function listFindings(key, query = "") {
  const res = await httpJson("GET", `${API_URL}/api/v1/findings${query}`, key);
  return {
    status: res.status,
    total: res.json?.total ?? (Array.isArray(res.json?.findings) ? res.json.findings.length : 0),
    findings: Array.isArray(res.json?.findings) ? res.json.findings : [],
  };
}

async function findingDetail(key, id) {
  const res = await httpJson("GET", `${API_URL}/api/v1/findings/${encodeURIComponent(id)}`, key);
  return { status: res.status, json: res.json };
}

async function ledger(key) {
  const res = await httpJson("GET", `${API_URL}/api/v1/credits/ledger`, key);
  const reservations = Array.isArray(res.json?.reservations) ? res.json.reservations : [];
  return { status: res.status, reservation_ids: reservations.map((r) => r.id).filter(Boolean).slice(0, 20) };
}

async function integrations(key) {
  const res = await httpJson("GET", `${API_URL}/api/v1/integrations`, key);
  const rows = Array.isArray(res.json) ? res.json : [];
  return {
    status: res.status,
    providers: rows.map((r) => String(r.provider || "")).filter(Boolean).sort(),
    row_count: rows.length,
    exposes_org_id: JSON.stringify(rows).includes("org_"),
  };
}

async function orgSnapshot(role, key) {
  const ownFindings = await listFindings(key, "?limit=25&status=open");
  const first = ownFindings.findings[0] || null;
  const detail = first?.id ? await findingDetail(key, first.id) : { status: 0, json: null };
  return {
    role,
    key: evidence(key),
    own_findings_status: ownFindings.status,
    own_findings_total: ownFindings.total,
    finding_id: first?.id || "",
    report_id: detail.json?.report_id || "",
    repository_present: Boolean(first?.repository),
    detail_status: detail.status,
    ledger: await ledger(key),
    integrations: await integrations(key),
  };
}

function containsAny(haystack, needles) {
  const text = JSON.stringify(haystack);
  return needles.filter(Boolean).some((needle) => text.includes(needle));
}

function sanitizeOrgSnapshot(snapshot) {
  return {
    role: snapshot.role,
    key: snapshot.key,
    own_findings_status: snapshot.own_findings_status,
    own_findings_total: snapshot.own_findings_total,
    finding_id: idEvidence(snapshot.finding_id),
    report_id: idEvidence(snapshot.report_id),
    repository_present: snapshot.repository_present,
    detail_status: snapshot.detail_status,
    ledger: {
      status: snapshot.ledger.status,
      reservation_count: snapshot.ledger.reservation_ids.length,
      reservation_id_suffixes: snapshot.ledger.reservation_ids.map((id) => suffix(id, 12)),
    },
    integrations: snapshot.integrations,
  };
}

function redactionSweep(summary, secrets) {
  const text = JSON.stringify(summary);
  const secretHits = secrets.filter(Boolean).filter((secret) => text.includes(secret)).length;
  const sensitivePatternHits = [
    /mg_(?:credits|ent|basic|pro|trial)_[A-Za-z0-9_-]{12,}/,
    /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/,
    /Bearer\s+[A-Za-z0-9._-]{12,}/,
  ].filter((pattern) => pattern.test(text)).length;
  return {
    redaction_clean: secretHits === 0 && sensitivePatternHits === 0,
    raw_secrets_written: secretHits > 0,
    exact_secret_hit_count: secretHits,
    sensitive_pattern_hit_count: sensitivePatternHits,
  };
}

async function directionProbe(viewer, target, viewerKey, targetSnapshot) {
  const probes = [];
  if (targetSnapshot.finding_id) {
    const detail = await findingDetail(viewerKey, targetSnapshot.finding_id);
    probes.push({
      resource: "findings.detail",
      viewer,
      target,
      status: detail.status,
      passed: detail.status === 404 || detail.status === 403,
      expectation: "403_or_404",
      target_finding_suffix: suffix(targetSnapshot.finding_id, 12),
    });
    const filtered = await listFindings(viewerKey, `?limit=25&finding_ids=${encodeURIComponent(targetSnapshot.finding_id)}`);
    probes.push({
      resource: "findings.list_by_id",
      viewer,
      target,
      status: filtered.status,
      total: filtered.total,
      passed: filtered.status === 200 && filtered.total === 0 && filtered.findings.length === 0,
      expectation: "200_zero_rows",
    });
    probes.push({
      resource: "reports.via_finding_report_id",
      viewer,
      target,
      status: filtered.status,
      total: filtered.total,
      passed: filtered.status === 200 && !containsAny(filtered, [targetSnapshot.report_id]),
      expectation: "wrong_org_cannot_recover_target_report_id_through_findings_api",
      target_report_suffix: suffix(targetSnapshot.report_id, 12),
      note: "The Go API has no member report-detail route; sarif_reports DB isolation is covered by rls_db_cross_org_probe.sh.",
    });
  } else {
    probes.push({
      resource: "findings.detail",
      viewer,
      target,
      passed: false,
      skipped: true,
      expectation: "target finding available after smoke upload",
    });
  }

  const viewerLedger = await ledger(viewerKey);
  probes.push({
    resource: "credits.ledger",
    viewer,
    target,
    status: viewerLedger.status,
    passed: viewerLedger.status === 200 && !containsAny(viewerLedger.reservation_ids, targetSnapshot.ledger.reservation_ids),
    expectation: "200_no_target_reservation_ids",
    target_reservation_id_suffixes: targetSnapshot.ledger.reservation_ids.map((id) => suffix(id, 12)),
  });

  const viewerIntegrations = await integrations(viewerKey);
  probes.push({
    resource: "integrations.list",
    viewer,
    target,
    status: viewerIntegrations.status,
    passed: viewerIntegrations.status === 200 && !viewerIntegrations.exposes_org_id,
    expectation: "200_own_org_rows_only_no_org_ids_in_payload",
    note: "Integration rows are selected by request org from the license-auth context; provider names are not unique cross-org identifiers.",
  });
  return probes;
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  if (PROD_TARGET && process.env.MG_WINDOW_ACK !== "1") {
    throw new Error("production RLS API probe requires MG_WINDOW_ACK=1");
  }
  const secret = loadSecretJson(requireEnv("MG_RLS_LICENSES_JSON"), "MG_RLS_LICENSES_JSON");
  const creditsKey = String(secret.credits_license_key || "");
  const enterpriseKey = String(secret.enterprise_license_key || "");
  if (!creditsKey || !enterpriseKey) {
    throw new Error("MG_RLS_LICENSES_JSON must contain credits_license_key and enterprise_license_key");
  }
  const secrets = [creditsKey, enterpriseKey];
  const version = await httpJson("GET", `${API_URL}/version`);
  const credits = await orgSnapshot("credits", creditsKey);
  const enterprise = await orgSnapshot("enterprise", enterpriseKey);
  const probes = [
    ...(await directionProbe("credits", "enterprise", creditsKey, enterprise)),
    ...(await directionProbe("enterprise", "credits", enterpriseKey, credits)),
  ];
  const failed = probes.filter((probe) => !probe.passed && !probe.skipped);
  const summary = {
    run_id: process.env.MG_RLS_RUN_ID || `rls_api_${RUN_STAMP}`,
    generated_at_utc: new Date().toISOString(),
    api_url: API_URL,
    script_path: path.relative(ROOT, __filename),
    secret_source: process.env.MG_RLS_SECRET_SOURCE || "MG_RLS_LICENSES_JSON via asm-exec dynamic ref",
    version: { status: version.status, body: redact(version.text, secrets).slice(0, 120) },
    orgs: {
      credits: sanitizeOrgSnapshot(credits),
      enterprise: sanitizeOrgSnapshot(enterprise),
    },
    probes,
    overall_verdict: failed.length === 0 ? "PASS" : "BLOCK",
    for_claude: {
      api_rls_probe_ready: failed.length === 0,
      failed_count: failed.length,
      prod_execution_pending: true,
    },
  };
  summary.redaction_sweep = redactionSweep(summary, secrets);
  await fs.writeFile(OUT_PATH, JSON.stringify(summary, null, 2), "utf8");
  console.log(JSON.stringify({ output: path.relative(ROOT, OUT_PATH), overall_verdict: summary.overall_verdict }, null, 2));
  return failed.length === 0 ? 0 : 2;
}

main().catch(async (err) => {
  await fs.mkdir(OUT_DIR, { recursive: true }).catch(() => {});
  const failure = {
    run_id: process.env.MG_RLS_RUN_ID || `rls_api_${RUN_STAMP}`,
    generated_at_utc: new Date().toISOString(),
    api_url: API_URL,
    overall_verdict: "HARNESS_ERROR",
    message: String(err?.message || err),
  };
  await fs.writeFile(OUT_PATH, JSON.stringify(failure, null, 2), "utf8");
  console.error(failure.message);
  process.exit(1);
});
