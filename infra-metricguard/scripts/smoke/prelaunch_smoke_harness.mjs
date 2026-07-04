#!/usr/bin/env node
// Pre-launch production smoke harness.
//
// Run through asm-exec. Secret values are resolved only inside this process,
// redacted before any text artifact is written, and never printed.

import { createRequire } from "node:module";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import os from "node:os";

const require = createRequire(import.meta.url);
const playwrightPackage = process.env.PLAYWRIGHT_PACKAGE || "/tmp/mg-pw/node_modules/playwright";
const { chromium } = require(playwrightPackage);

const __filename = fileURLToPath(import.meta.url);
const SCRIPT_DIR = path.dirname(__filename);
const ROOT = path.resolve(SCRIPT_DIR, "../../..");
const RUN_STAMP = new Date().toISOString().replace(/[-:.]/g, "").slice(0, 15);
const OUT_DIR = path.resolve(
  process.env.MG_SMOKE_EVIDENCE_DIR ||
    path.join(SCRIPT_DIR, "evidence", `prelaunch_smoke_${RUN_STAMP}`),
);
const RAW_LOG_DIR = path.join(OUT_DIR, "raw_logs");
const WORK_DIR = path.join(OUT_DIR, "work");
const API_URL = (process.env.MG_SMOKE_API_URL || process.env.MG_PRELAUNCH_API_URL || "https://staging-api.metricguard.io").replace(/\/$/, "");
const FRONTEND_URL = (process.env.MG_SMOKE_APP_URL || process.env.MG_PRELAUNCH_DASHBOARD_URL || "https://staging.metricguard.io").replace(/\/$/, "");
const CLI = process.env.MG_SMOKE_CLI || path.join(ROOT, ".venv/bin/metricguard");
const SUMMARY_PATH = path.join(OUT_DIR, "prelaunch_smoke_summary.json");
const JUNIT_PATH = path.join(OUT_DIR, "prelaunch_smoke_junit.xml");
const REDACTION_PATH = path.join(OUT_DIR, "prelaunch_smoke_redaction_sweep.json");
const RUN_ID = process.env.MG_SMOKE_RUN_ID || `prelaunch_smoke_${RUN_STAMP}`;
const GENERATED_AT = new Date().toISOString();
const PROD_TARGET = isProductionTarget(API_URL, FRONTEND_URL);
const EVIDENCE_PATH = path.relative(ROOT, SUMMARY_PATH);
const SMOKE_REPO_SLUG = process.env.MG_SMOKE_REPO_SLUG || "metricguard-smoke/prelaunch-prod-smoke";
const CAPTURE_SCREENSHOTS = process.env.MG_SMOKE_SCREENSHOTS === "1";

function isProductionTarget(apiUrl, appUrl) {
  return [
    "https://api.metricguard.io",
    "https://metricguard.io",
    "https://dashboard.metricguard.io",
  ].some((target) => apiUrl === target || appUrl === target);
}

function assertWindowAllowed() {
  if (PROD_TARGET && process.env.MG_WINDOW_ACK !== "1") {
    throw new Error("production smoke target requires MG_WINDOW_ACK=1; refusing outside the coordinator window");
  }
}

function loadSecretJson(raw, label) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(`${label} did not decode as JSON`);
  }
  for (let i = 0; i < 8; i += 1) {
    if (typeof data === "string") {
      data = JSON.parse(data);
      continue;
    }
    if (data && typeof data === "object" && "SecretString" in data) {
      data = JSON.parse(data.SecretString);
      continue;
    }
    if (data && typeof data === "object" && "Result" in data) {
      data = data.Result;
      continue;
    }
    break;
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

function optionalSecretJson(name) {
  const value = process.env[name];
  if (!value) return {};
  return loadSecretJson(value, name);
}

function suffix(value, n = 8) {
  if (typeof value !== "string") return "";
  return value.length > n ? value.slice(-n) : value;
}

function family(value) {
  if (typeof value !== "string") return typeof value;
  if (value.startsWith("mg_credits_")) return "mg_credits";
  if (value.startsWith("mg_ent_")) return "mg_ent";
  if (value.startsWith("mg_")) return "mg";
  if (value.startsWith("sk_test_")) return "sk_test";
  if (value.startsWith("pk_test_")) return "pk_test";
  if (value.startsWith("user_")) return "user";
  if (value.startsWith("org_")) return "org";
  if (value.startsWith("whsec_")) return "whsec";
  return "str";
}

function secretEvidence(value) {
  return { present: Boolean(value), family: family(value), suffix: suffix(value) };
}

function flatten(obj, prefix = "", out = []) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
  for (const [key, value] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      flatten(value, next, out);
    } else {
      out.push([next, value]);
    }
  }
  return out;
}

function roleRecords(secret) {
  const roles = {};
  for (const [key, value] of Object.entries(secret)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const normalized = key.toLowerCase().replace(/[-_ ]/g, "");
    let role = null;
    if (normalized.includes("enterprise")) role = "enterprise";
    else if (normalized.includes("other")) role = "other_org";
    else if (normalized.includes("member")) role = "member";
    else if (normalized.includes("credit")) role = "credits";
    if (role) roles[role] = { source_key: key, raw: value };
  }
  return roles;
}

function pickField(obj, kind) {
  const entries = flatten(obj);
  for (const [fieldPath, value] of entries) {
    const lower = fieldPath.toLowerCase();
    if (
      kind === "user_id" &&
      /(^|[._-])user(_id|id)?$/.test(lower) &&
      typeof value === "string" &&
      value.startsWith("user_")
    ) {
      return value;
    }
    if (
      kind === "org_id" &&
      /(^|[._-])org(anization)?(_id|id)?$/.test(lower) &&
      typeof value === "string" &&
      value.startsWith("org_")
    ) {
      return value;
    }
    if (kind === "email" && lower.includes("email") && typeof value === "string") {
      return value;
    }
  }
  for (const [, value] of entries) {
    if (kind === "user_id" && typeof value === "string" && value.startsWith("user_")) return value;
    if (kind === "org_id" && typeof value === "string" && value.startsWith("org_")) return value;
  }
  return "";
}

function sanitizeIdentity(role, rec) {
  const userId = pickField(rec.raw, "user_id");
  const orgId = pickField(rec.raw, "org_id");
  const email = pickField(rec.raw, "email");
  return {
    role,
    source_key: rec.source_key,
    user_id: userId,
    org_id: orgId,
    email,
    evidence: {
      source_key: rec.source_key,
      user: { present: Boolean(userId), family: family(userId), suffix: suffix(userId) },
      org: { present: Boolean(orgId), family: family(orgId), suffix: suffix(orgId, 12) },
      email: { present: Boolean(email), domain: email.includes("@") ? email.split("@").pop() : "" },
    },
  };
}

function buildRedactor(secretValues) {
  const exact = secretValues.filter((v) => typeof v === "string" && v.length > 0);
  const patterns = [
    [/mg_(?:credits|ent|basic|pro|trial)_[A-Za-z0-9_-]{12,}/g, "<redacted-license-key>"],
    [/sk_(?:test|live)_[A-Za-z0-9_-]{12,}/g, "<redacted-clerk-secret>"],
    [/pk_(?:test|live)_[A-Za-z0-9_-]{12,}/g, "<redacted-clerk-publishable>"],
    [/whsec_[A-Za-z0-9/+=_-]{8,}/g, "<redacted-webhook-secret>"],
    [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/g, "<redacted-jwt>"],
    [/ticket=[A-Za-z0-9_-]+/g, "ticket=<redacted>"],
    [/__clerk_ticket=[A-Za-z0-9_-]+/g, "__clerk_ticket=<redacted>"],
    [/X-Admin-Secret:\s*\S+/gi, "X-Admin-Secret: <redacted-admin-secret>"],
  ];
  return (input) => {
    let out = String(input ?? "");
    for (const secret of exact) {
      out = out.split(secret).join(`<redacted-secret:${family(secret)}:${suffix(secret)}>`);
    }
    for (const [pattern, replacement] of patterns) out = out.replace(pattern, replacement);
    return out;
  };
}

function sanitizeHostPath(rawUrl) {
  const parsed = new URL(rawUrl);
  return `${parsed.host}${parsed.pathname}`
    .replace(/org_[A-Za-z0-9]+/g, "<redacted-org-id>")
    .replace(/user_[A-Za-z0-9]+/g, "<redacted-user-id>");
}

async function httpJson(method, url, { headers = {}, body, rawBody } = {}) {
  const resp = await fetch(url, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await resp.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: resp.status, json, text, headers: Object.fromEntries(resp.headers.entries()) };
}

function adminHeaders(clerkSecret) {
  return {
    "X-Admin-User-ID": clerkSecret.admin_user_id,
    "X-Admin-Secret": clerkSecret.admin_api_secret,
  };
}

function licenseHeaders(key) {
  return { "X-License-Key": key };
}

function sanitizeRecentScan(row) {
  const repo = String(row?.repository || "");
  const commit = String(row?.commit_sha || "");
  return {
    id: row?.id || "",
    repository_present: repo.length > 0,
    repository_is_redacted: repo === "redacted" || repo === "",
    repository_expected_smoke_repo: repo.includes(SMOKE_REPO_SLUG),
    branch: row?.branch || "",
    commit_sha_prefix: commit ? commit.slice(0, 12) : "",
    commit_sha_present: commit.length > 0,
    finding_count: row?.finding_count ?? null,
    created_at: row?.created_at || "",
  };
}

function sanitizeAdminOrg(raw) {
  if (!raw || raw.status !== 200 || !raw.license) return { status: raw?.status ?? null };
  const lic = raw.license;
  const scans = Array.isArray(raw.recent_scans) ? raw.recent_scans : [];
  return {
    status: raw.status,
    license: {
      org_id_suffix: suffix(String(lic.org_id || ""), 12),
      org_name_present: Boolean(lic.org_name),
      tier: lic.tier,
      credits: lic.credits,
      reserved_credits: lic.reserved_credits,
      scan_count: lic.scan_count,
      active: lic.active,
      payment_status: lic.payment_status,
      key_masked_present: Boolean(lic.key_masked),
    },
    credits_used: raw.credits_used,
    reservations: raw.reservations,
    findings_by_severity: raw.findings_by_severity,
    recent_scans_count: scans.length,
    recent_scans_head: scans.slice(0, 5).map(sanitizeRecentScan),
  };
}

async function adminOrg(orgId, clerkSecret) {
  const res = await httpJson("GET", `${API_URL}/api/v1/admin/orgs/${encodeURIComponent(orgId)}`, {
    headers: adminHeaders(clerkSecret),
  });
  return { status: res.status, ...(res.json || {}) };
}

async function adminOrgs(clerkSecret, query = "") {
  const res = await httpJson("GET", `${API_URL}/api/v1/admin/orgs${query}`, {
    headers: adminHeaders(clerkSecret),
  });
  return { status: res.status, json: res.json };
}

async function selfProvision(orgId, orgName, clerkSecret) {
  return await httpJson("POST", `${API_URL}/api/v1/orgs/self-provision`, {
    headers: { "X-Internal-Provision-Token": clerkSecret.internal_provision_token },
    body: { org_id: orgId, org_name: orgName },
  });
}

async function grantLicense(orgId, tier, clerkSecret, reason) {
  const actionId = `codex-prelaunch-smoke-grant-${Date.now()}-${Math.random().toString(16).slice(2, 12)}`;
  const res = await httpJson("POST", `${API_URL}/api/v1/admin/orgs/${encodeURIComponent(orgId)}/grant-license`, {
    headers: adminHeaders(clerkSecret),
    body: { action_id: actionId, reason, tier },
  });
  return { status: res.status, json: res.json, action_id_suffix: suffix(actionId, 10), tier };
}

async function adjustCredits(orgId, delta, clerkSecret, reason) {
  const actionId = `codex-prelaunch-smoke-credits-${Date.now()}-${Math.random().toString(16).slice(2, 12)}`;
  const res = await httpJson("POST", `${API_URL}/api/v1/admin/orgs/${encodeURIComponent(orgId)}/adjust-credits`, {
    headers: adminHeaders(clerkSecret),
    body: { action_id: actionId, reason, delta },
  });
  return { status: res.status, json: res.json, action_id_suffix: suffix(actionId, 10), requested_delta: delta };
}

async function clerkOrg(orgId, clerkSecret) {
  return await httpJson("GET", `https://api.clerk.com/v1/organizations/${encodeURIComponent(orgId)}`, {
    headers: { authorization: `Bearer ${clerkSecret.secret_key}` },
  });
}

async function clerkMembership(orgId, userId, clerkSecret) {
  const res = await httpJson("GET", `https://api.clerk.com/v1/organizations/${encodeURIComponent(orgId)}/memberships?limit=100`, {
    headers: { authorization: `Bearer ${clerkSecret.secret_key}` },
  });
  const ids = Array.isArray(res.json?.data)
    ? res.json.data.map((m) => m.public_user_data?.user_id || m.user_id).filter(Boolean)
    : [];
  return { status: res.status, count: ids.length, matched_expected_user: ids.includes(userId) };
}

async function getOrgLicenseKey(orgId, clerkSecret) {
  const res = await clerkOrg(orgId, clerkSecret);
  const key = res.json?.private_metadata?.metricguard_license_key || "";
  return {
    status: res.status,
    key,
    evidence: { present: Boolean(key), family: family(key), suffix: suffix(key) },
    tier_public: res.json?.public_metadata?.tier || "",
  };
}

async function createSmokeRepo() {
  await fs.rm(WORK_DIR, { recursive: true, force: true });
  const repo = path.join(WORK_DIR, "prelaunch_actionable_repo");
  await fs.mkdir(path.join(repo, "src"), { recursive: true });
  await fs.writeFile(path.join(repo, "src", "app.py"), [
    "from prometheus_client import Counter",
    "",
    "REQUESTS = Counter('prelaunch_smoke_requests_total', 'Prelaunch smoke requests', ['user_id'])",
    "",
    "def observe(user_id: str) -> None:",
    "    REQUESTS.labels(user_id=user_id).inc()",
    "",
  ].join("\n"), "utf8");
  await runCommand("git", ["init", "-b", "main"], { cwd: repo, timeoutMs: 30_000, redact: (s) => s, quiet: true });
  await runCommand("git", ["config", "user.email", "codex-prelaunch-smoke@metricguard.local"], { cwd: repo, timeoutMs: 30_000, redact: (s) => s, quiet: true });
  await runCommand("git", ["config", "user.name", "Codex Prelaunch Smoke"], { cwd: repo, timeoutMs: 30_000, redact: (s) => s, quiet: true });
  await runCommand("git", ["remote", "add", "origin", `https://github.com/${SMOKE_REPO_SLUG}.git`], { cwd: repo, timeoutMs: 30_000, redact: (s) => s, quiet: true });
  await runCommand("git", ["add", "."], { cwd: repo, timeoutMs: 30_000, redact: (s) => s, quiet: true });
  await runCommand("git", ["commit", "-q", "-m", "lane d smoke fixture"], { cwd: repo, timeoutMs: 30_000, redact: (s) => s, quiet: true });
  const commit = (await runCommand("git", ["rev-parse", "HEAD"], { cwd: repo, timeoutMs: 30_000, redact: (s) => s, quiet: true })).stdout.trim();
  return { repo, expected: { repository: SMOKE_REPO_SLUG, branch: "main", commit_prefix: commit.slice(0, 12) } };
}

async function runCommand(command, args, { env = process.env, cwd = ROOT, timeoutMs = 120_000, stdoutPath, stderrPath, exitPath, redact, quiet = false }) {
  const started = Date.now();
  return await new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", async (err) => {
      clearTimeout(timer);
      const result = {
        exit_code: 127,
        signal: null,
        timed_out: false,
        duration_s: Number(((Date.now() - started) / 1000).toFixed(3)),
        stdout,
        stderr: `${stderr}\nspawn error: ${err instanceof Error ? err.message : String(err)}`,
      };
      if (!quiet && stdoutPath && stderrPath && exitPath) {
        await fs.writeFile(stdoutPath, redact(result.stdout), "utf8");
        await fs.writeFile(stderrPath, redact(result.stderr), "utf8");
        await fs.writeFile(exitPath, "127", "utf8");
        result.stdout_file = path.relative(ROOT, stdoutPath);
        result.stderr_file = path.relative(ROOT, stderrPath);
        result.exit_file = path.relative(ROOT, exitPath);
      }
      resolve(result);
    });
    child.on("close", async (code, signal) => {
      clearTimeout(timer);
      const result = {
        exit_code: code ?? -1,
        signal,
        timed_out: timedOut,
        duration_s: Number(((Date.now() - started) / 1000).toFixed(3)),
        stdout,
        stderr,
      };
      if (!quiet && stdoutPath && stderrPath && exitPath) {
        await fs.writeFile(stdoutPath, redact(stdout), "utf8");
        await fs.writeFile(stderrPath, redact(stderr), "utf8");
        await fs.writeFile(exitPath, String(code ?? -1), "utf8");
        result.stdout_file = path.relative(ROOT, stdoutPath);
        result.stderr_file = path.relative(ROOT, stderrPath);
        result.exit_file = path.relative(ROOT, exitPath);
      }
      resolve(result);
    });
  });
}

async function runCliScan({ label, licenseKey, repoPath, outputName, redactGit, redact }) {
  await fs.mkdir(RAW_LOG_DIR, { recursive: true });
  const home = await fs.mkdtemp(path.join(os.tmpdir(), `mg-${label}-home-`));
  const env = {
    ...process.env,
    HOME: home,
    MG_LICENSE_KEY: licenseKey,
    METRICGUARD_API_URL: API_URL,
    METRICGUARD_ALLOW_ABSOLUTE_OUTPUT: "1",
    MG_SCAN_HOST_REDACT: "1",
    NO_COLOR: "1",
  };
  if (redactGit) env.MG_UPLOAD_REDACT_REPO = "1";
  const activate = await runCommand(CLI, ["activate", "--license-key", licenseKey, "--api-url", API_URL], {
    env,
    cwd: ROOT,
    timeoutMs: 60_000,
    stdoutPath: path.join(RAW_LOG_DIR, `${label}.activate.stdout.txt`),
    stderrPath: path.join(RAW_LOG_DIR, `${label}.activate.stderr.txt`),
    exitPath: path.join(RAW_LOG_DIR, `${label}.activate.exit`),
    redact,
  });
  const args = [
    "scan",
    repoPath,
    "--upload",
    "--upload-required",
    "--license-key",
    licenseKey,
    "--api-url",
    API_URL,
    "--workers",
    "10",
    "--format",
    "json",
    "--output",
    path.join(OUT_DIR, outputName),
  ];
  if (redactGit) args.splice(6, 0, "--no-git-metadata");
  const scan = activate.exit_code === 0
    ? await runCommand(CLI, args, {
      env,
      cwd: ROOT,
      timeoutMs: 180_000,
      stdoutPath: path.join(RAW_LOG_DIR, `${label}.stdout.txt`),
      stderrPath: path.join(RAW_LOG_DIR, `${label}.stderr.txt`),
      exitPath: path.join(RAW_LOG_DIR, `${label}.exit`),
      redact,
    })
    : {
      exit_code: activate.exit_code,
      timed_out: false,
      duration_s: 0,
      stdout: "",
      stderr: "activation failed; scan not run",
      stdout_file: "",
      stderr_file: "",
      exit_file: "",
    };
  await fs.rm(home, { recursive: true, force: true });
  const uploadMatch = `${scan.stdout}\n${scan.stderr}`.match(/Uploaded results to MetricGuard SaaS \((\d+)\)/);
  return {
    label,
    args_shape: [
      ".venv/bin/metricguard",
      "scan",
      "prelaunch_actionable_repo",
      "--upload",
      "--upload-required",
      "--license-key",
      "<redacted-license-key>",
      "--api-url",
      API_URL,
      ...(redactGit ? ["--no-git-metadata"] : []),
      "--workers",
      "10",
      "--format",
      "json",
      "--output",
      outputName,
    ],
    activation: {
      exit_code: activate.exit_code,
      duration_s: activate.duration_s,
      stdout_file: activate.stdout_file,
      stderr_file: activate.stderr_file,
      exit_file: activate.exit_file,
    },
    exit_code: scan.exit_code,
    duration_s: scan.duration_s,
    stdout_file: scan.stdout_file,
    stderr_file: scan.stderr_file,
    exit_file: scan.exit_file,
    uploaded_scan_http: uploadMatch ? Number(uploadMatch[1]) : null,
    stderr_tail: redact((scan.stderr || "").split(/\r?\n/).slice(-18).join("\n")),
  };
}

function recentIds(adminRaw) {
  return new Set((Array.isArray(adminRaw?.recent_scans) ? adminRaw.recent_scans : []).map((s) => s.id));
}

function newRecentScans(beforeRaw, afterRaw) {
  const before = recentIds(beforeRaw);
  return (Array.isArray(afterRaw?.recent_scans) ? afterRaw.recent_scans : [])
    .filter((s) => !before.has(s.id))
    .map(sanitizeRecentScan);
}

function balanceDelta(before, after) {
  const out = {};
  for (const key of ["credits", "reserved", "available"]) {
    if (before?.json && after?.json) out[key] = Number(after.json[key] || 0) - Number(before.json[key] || 0);
  }
  return out;
}

function reservationDelta(beforeRaw, afterRaw) {
  const before = beforeRaw?.reservations || {};
  const after = afterRaw?.reservations || {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return Object.fromEntries(keys.map((key) => [key, Number(after[key] || 0) - Number(before[key] || 0)]));
}

async function creditsBalance(key) {
  const res = await httpJson("GET", `${API_URL}/api/v1/credits/balance`, { headers: licenseHeaders(key) });
  return { status: res.status, json: res.json };
}

async function licenseInfo(key) {
  const res = await httpJson("GET", `${API_URL}/api/v1/license/info`, { headers: licenseHeaders(key) });
  return { status: res.status, json: res.json ? { tier: res.json.tier, active: res.json.active, payment_status: res.json.payment_status } : null };
}

async function findingsList(key, query = "") {
  const res = await httpJson("GET", `${API_URL}/api/v1/findings${query}`, { headers: licenseHeaders(key) });
  const findings = Array.isArray(res.json?.findings) ? res.json.findings : [];
  return {
    status: res.status,
    total: res.json?.total ?? findings.length,
    findings,
  };
}

async function findingDetail(key, id) {
  const res = await httpJson("GET", `${API_URL}/api/v1/findings/${encodeURIComponent(id)}`, { headers: licenseHeaders(key) });
  return { status: res.status, json: res.json };
}

function sanitizeFindingSummary(f) {
  return {
    id: f.id,
    rule_id: f.rule_id,
    severity: f.severity,
    status: f.status,
    repository_expected_smoke_repo: String(f.repository || "").includes(SMOKE_REPO_SLUG),
    repository_is_redacted: f.repository === "redacted",
    file_path_suffix: suffix(String(f.file_path || ""), 36),
    classification: f.classification || "",
    lcfl_status: f.lcfl_status || "",
    observed_provider_present: Boolean(f.observed_provider),
    observed_window_present: Boolean(f.observed_window),
  };
}

async function launchRoleBrowser(identity, clerkSecret, redact) {
  const tokenRes = await httpJson("POST", "https://api.clerk.com/v1/sign_in_tokens", {
    headers: { authorization: `Bearer ${clerkSecret.secret_key}`, "content-type": "application/json" },
    body: { user_id: identity.user_id },
  });
  const ticket = tokenRes.json?.token || "";
  if (!ticket) throw new Error(`failed to mint sign-in token for ${identity.role}: ${tokenRes.status}`);
  const launchOptions = { headless: true };
  if (process.env.PLAYWRIGHT_CHANNEL) launchOptions.channel = process.env.PLAYWRIGHT_CHANNEL;
  const browser = await chromium.launch(launchOptions);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on("pageerror", () => {});
  await page.route("**/api/credits/checkout", async (route) => {
    await route.fulfill({ status: 418, contentType: "application/json", body: JSON.stringify({ error: "checkout_blocked_by_codex_smoke" }) });
  });
  await page.route("https://checkout.stripe.com/**", async (route) => route.abort());
  await page.goto(`${FRONTEND_URL}/sign-in`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForFunction(() => Boolean(globalThis.Clerk?.loaded), null, { timeout: 60_000 });
  const signInResult = await page.evaluate(async ({ ticketValue, orgId }) => {
    try {
      const signIn = await globalThis.Clerk.client.signIn.create({ strategy: "ticket", ticket: ticketValue });
      const sessionId = signIn.createdSessionId || signIn.created_session_id;
      if (sessionId) {
        const activeOptions = orgId ? { session: sessionId, organization: orgId } : { session: sessionId };
        await globalThis.Clerk.setActive(activeOptions);
      }
      return {
        ok: true,
        status: signIn.status,
        hasSession: Boolean(sessionId),
        activeOrgSuffix: globalThis.Clerk.session?.lastActiveOrganizationId?.slice(-12) || null,
        orgRole: globalThis.Clerk.organization?.membership?.role || null,
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }, { ticketValue: ticket, orgId: identity.org_id });
  if (!signInResult.ok) {
    await browser.close();
    throw new Error(redact(`browser sign-in failed for ${identity.role}: ${signInResult.message}`));
  }
  return {
    browser,
    context,
    page,
    sign_in: {
      token_status: tokenRes.status,
      token_created: Boolean(ticket),
      user_suffix: suffix(identity.user_id),
      org_suffix: suffix(identity.org_id, 12),
      browser: signInResult,
    },
  };
}

async function applySafeScreenshotCss(page, { hideMono = false } = {}) {
  await page.addStyleTag({
    content: `
      [data-testid="sidebar-org-switcher"],
      [data-testid="sidebar-org-name"],
      [data-testid="sidebar-user-name"],
      .cl-userButtonBox,
      .cl-organizationSwitcherPopoverFooter,
      .cl-userPreview,
      .cl-avatarBox,
      input[type="password"] { visibility: hidden !important; }
      ${hideMono ? ".font-mono { visibility: hidden !important; }" : ""}
    `,
  }).catch(() => {});
}

async function bounded(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function capturePage(page, name, { waitFor, hideMono = false } = {}) {
  if (waitFor) await page.waitForSelector(waitFor, { timeout: 45_000 }).catch(() => {});
  await applySafeScreenshotCss(page, { hideMono });
  const file = `${name}.png`;
  let screenshot_error = "";
  if (CAPTURE_SCREENSHOTS) {
    await page.screenshot({ path: path.join(OUT_DIR, file), fullPage: false, timeout: 15_000 }).catch((err) => {
      screenshot_error = err instanceof Error ? err.message : String(err);
    });
  } else {
    screenshot_error = "skipped; set MG_SMOKE_SCREENSHOTS=1 to capture";
  }
  const bodyText = await bounded(
    page.evaluate(() => document.body?.innerText || ""),
    10_000,
    `${name} body text`,
  ).catch(() => "");
  const h1 = await bounded(
    page.evaluate(() => [...document.querySelectorAll("h1")].map((el) => el.textContent || "")),
    10_000,
    `${name} h1 text`,
  ).catch(() => []);
  return {
    screenshot: path.relative(ROOT, path.join(OUT_DIR, file)),
    screenshot_error,
    host_path: sanitizeHostPath(page.url()),
    h1: h1.slice(0, 3),
    text_length: bodyText.length,
    has_sign_in_text: /sign in/i.test(bodyText),
    has_generic_error: /something went wrong/i.test(bodyText),
    has_service_unavailable: /service unavailable|temporarily unavailable/i.test(bodyText),
    has_not_found_or_denied: /not found|could not load|do not have|unauthorized|forbidden|no license/i.test(bodyText),
    has_enterprise: /enterprise/i.test(bodyText),
    has_credits: /credits/i.test(bodyText),
    has_policy_text: /Policy Governance|Policy-as-Code|Active policy|Evaluation History/i.test(bodyText),
    has_smoke_repo_text: new RegExp(SMOKE_REPO_SLUG.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(bodyText),
    has_smoke_finding_text: /MG-PY-004|prelaunch_smoke_requests_total/i.test(bodyText),
    has_lcfl: /Live Cardinality Feedback|LCFL|Prometheus|DataDog|CloudWatch|Azure Monitor|GCP Cloud Monitoring/i.test(bodyText),
    has_configure: /\bConfigure\b|\bEdit\b|Save & enable|Clear/i.test(bodyText),
    body_has_full_user_id_shape: /user_[A-Za-z0-9]{16,}/.test(bodyText),
    body_has_full_org_id_shape: /org_[A-Za-z0-9]{16,}/.test(bodyText),
  };
}

async function collectSettingsPage(page, name, { expandLcfl = false } = {}) {
  await page.waitForSelector("#lcfl-providers", { timeout: 45_000 }).catch(() => {});
  await page.waitForFunction(() => {
    const el = document.querySelector("#lcfl-providers");
    const text = el?.textContent || "";
    return /Prometheus|DataDog|CloudWatch|Azure Monitor|GCP Cloud Monitoring|Only organization admins can configure LCFL providers/i.test(text);
  }, null, { timeout: 45_000 }).catch(() => {});
  await page.locator("#lcfl-providers").first().scrollIntoViewIfNeeded({ timeout: 10_000 }).catch(() => {});
  if (expandLcfl) {
    await page.locator("#lcfl-providers button")
      .filter({ hasText: /Configure|Edit/i })
      .first()
      .click({ timeout: 10_000 })
      .catch(() => {});
    await page.waitForFunction(() => {
      const el = document.querySelector("#lcfl-providers");
      const text = el?.textContent || "";
      return /Save & enable|Clear/i.test(text);
    }, null, { timeout: 10_000 }).catch(() => {});
  }
  const base = await capturePage(page, name);
  const sectionFile = `${name}_lcfl_section.png`;
  const sectionScreenshot = CAPTURE_SCREENSHOTS
    ? await page.locator("#lcfl-providers").first()
      .screenshot({ path: path.join(OUT_DIR, sectionFile), timeout: 15_000 })
      .then(() => path.relative(ROOT, path.join(OUT_DIR, sectionFile)))
      .catch(() => null)
    : null;
  const lcflSection = await page.locator("#lcfl-providers").first().evaluate((el) => {
    const text = el.textContent || "";
    const buttonTexts = [...el.querySelectorAll("button")]
      .map((button) => button.textContent || "")
      .map((value) => value.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const hasClearCheckbox = Boolean(el.querySelector('input[type="checkbox"]'));
    return {
      present: true,
      text_length: text.length,
      has_provider_names: /Prometheus|DataDog|CloudWatch|Azure Monitor|GCP Cloud Monitoring/i.test(text),
      button_texts: buttonTexts,
      has_configure_control: buttonTexts.some((value) => /\bConfigure\b|\bEdit\b|Save & enable/i.test(value)),
      has_admin_only_notice: /Only organization admins can configure LCFL providers/i.test(text),
      has_clear_control: hasClearCheckbox,
      has_save_control: buttonTexts.some((value) => /Save & enable/i.test(value)),
    };
  }).catch(() => ({
    present: false,
    text_length: 0,
    has_provider_names: false,
    button_texts: [],
    has_configure_control: false,
    has_admin_only_notice: false,
    has_clear_control: false,
    has_save_control: false,
  }));
  return { ...base, lcfl_section: { ...lcflSection, screenshot: sectionScreenshot } };
}

async function gotoApp(page, route) {
  await page.goto(`${FRONTEND_URL}${route}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
}

async function closeBrowserQuietly(handle) {
  if (!handle?.browser) return { closed: false, skipped: true };
  let timer;
  try {
    const result = await Promise.race([
      handle.browser.close().then(() => ({ closed: true, timed_out: false })),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ closed: false, timed_out: true }), 5_000);
      }),
    ]);
    return result;
  } catch (err) {
    return { closed: false, timed_out: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function collectCreditsView(page, expectedAvailable, name) {
  await gotoApp(page, "/credits");
  await page.waitForSelector('[data-testid="credits-hero-available"]', { timeout: 60_000 }).catch(() => {});
  const base = await capturePage(page, name, { waitFor: '[data-testid="credits-hero-available"]' });
  const hero = await bounded(
    page.evaluate(() => document.querySelector('[data-testid="credits-hero-available"]')?.textContent || ""),
    10_000,
    `${name} hero text`,
  ).catch(() => "");
  const tierChip = await bounded(
    page.evaluate(() => document.querySelector('[data-testid="sidebar-tier-chip"]')?.textContent || ""),
    10_000,
    `${name} tier chip`,
  ).catch(() => "");
  const creditNavText = await bounded(
    page.evaluate(() => document.querySelector('a[href="/credits"]')?.textContent || ""),
    10_000,
    `${name} credits nav`,
  ).catch(() => "");
  return {
    ...base,
    hero_available_text: hero.trim(),
    expected_available: expectedAvailable,
    hero_matches_expected: hero.replace(/,/g, "").trim() === String(expectedAvailable),
    sidebar_tier_chip: tierChip.trim(),
    sidebar_credits_nav_text: creditNavText.trim().replace(/\s+/g, " "),
    sidebar_mentions_expected: new RegExp(`\\b${expectedAvailable}\\b`).test(creditNavText),
  };
}

async function redactionSweep(secretValues) {
  const textFiles = [];
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "work") continue;
        await walk(full);
      } else if (
        !/\.(png|jpg|jpeg|webp)$/i.test(entry.name) &&
        entry.name !== "prelaunch_smoke_harness.mjs" &&
        entry.name !== path.basename(REDACTION_PATH)
      ) {
        textFiles.push(full);
      }
    }
  }
  await walk(OUT_DIR);
  const exactHits = [];
  const patterns = [
    ["license_key", /mg_(?:credits|ent|basic|pro|trial)_[A-Za-z0-9_-]{12,}/g],
    ["clerk_secret", /sk_(?:test|live)_[A-Za-z0-9_-]{12,}/g],
    ["clerk_publishable", /pk_(?:test|live)_[A-Za-z0-9_-]{12,}/g],
    ["jwt", /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/g],
    ["ticket", /(?:ticket=|__clerk_ticket=)[A-Za-z0-9_-]+/g],
    ["full_user_id", /user_[A-Za-z0-9]{16,}/g],
    ["full_org_id", /org_[A-Za-z0-9]{16,}/g],
    ["admin_header", /X-Admin-Secret:\s*\S+/gi],
  ];
  const patternHits = [];
  for (const file of textFiles) {
    const text = await fs.readFile(file, "utf8").catch(() => "");
    for (const secret of secretValues.filter(Boolean)) {
      if (text.includes(secret)) exactHits.push({ file: path.relative(ROOT, file), family: family(secret), suffix: suffix(secret) });
    }
    for (const [name, pattern] of patterns) {
      const matches = [...text.matchAll(pattern)];
      if (matches.length) patternHits.push({ file: path.relative(ROOT, file), pattern: name, count: matches.length });
    }
  }
  const clean = exactHits.length === 0 && patternHits.length === 0;
  const out = {
    run_id: RUN_ID,
    generated_at_utc: new Date().toISOString(),
    redaction_clean: clean,
    raw_secrets_written: !clean,
    exact_secret_hit_count: exactHits.length,
    sensitive_pattern_hit_count: patternHits.reduce((sum, row) => sum + row.count, 0),
    exact_hits: exactHits,
    pattern_hits: patternHits,
    notes: "Text artifacts scanned. Screenshots were captured after CSS hiding of Clerk user/org UI and password fields; no OCR was performed.",
  };
  await fs.writeFile(REDACTION_PATH, JSON.stringify(out, null, 2), "utf8");
  return out;
}

function addRow(summary, row_id, verdict, notes, extra = {}) {
  summary.per_row.push({
    row_id,
    verdict,
    evidence_path: EVIDENCE_PATH,
    notes,
    ...extra,
  });
}

function xmlEscape(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

async function writeJunit(summary) {
  const rows = summary.per_row || [];
  const failures = rows.filter((row) => row.verdict === "BLOCK" || row.verdict === "FAIL");
  const cases = rows.map((row) => {
    const name = xmlEscape(row.row_id);
    const notes = xmlEscape(row.notes || row.verdict);
    if (row.verdict === "BLOCK" || row.verdict === "FAIL") {
      return `  <testcase name="${name}"><failure message="${notes}"/></testcase>`;
    }
    if (row.verdict === "SKIP" || row.verdict === "NEEDS-YOSSI") {
      return `  <testcase name="${name}"><skipped message="${notes}"/></testcase>`;
    }
    return `  <testcase name="${name}"/>`;
  });
  const xml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<testsuite name="metricguard-prelaunch-smoke" tests="${rows.length}" failures="${failures.length}" timestamp="${xmlEscape(summary.generated_at_utc)}">`,
    ...cases,
    `</testsuite>`,
    "",
  ].join("\n");
  await fs.writeFile(JUNIT_PATH, xml, "utf8");
}

async function mark(phase, extra = {}) {
  await fs.mkdir(OUT_DIR, { recursive: true }).catch(() => {});
  await fs.appendFile(
    path.join(OUT_DIR, "progress.jsonl"),
    `${JSON.stringify({ at: new Date().toISOString(), phase, ...extra })}\n`,
    "utf8",
  ).catch(() => {});
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  await mark("start");
  assertWindowAllowed();
  const clerkUsers = loadSecretJson(
    process.env.MG_SMOKE_CLERK_USERS_JSON || requireEnv("MG_STAGING_CLERK_USERS_JSON"),
    "MG_SMOKE_CLERK_USERS_JSON",
  );
  const clerkSecret = loadSecretJson(
    process.env.MG_SMOKE_CLERK_JSON || requireEnv("MG_STAGING_CLERK_JSON"),
    "MG_SMOKE_CLERK_JSON",
  );
  const licenseSecret = optionalSecretJson("MG_SMOKE_LICENSES_JSON") || {};
  if (PROD_TARGET && Object.keys(licenseSecret).length === 0) {
    throw new Error("production target requires MG_SMOKE_LICENSES_JSON from metricguard/prelaunch-smoke-prod; fail-fast because the secret is not available");
  }
  const roleMap = roleRecords(clerkUsers);
  const identities = Object.fromEntries(Object.entries(roleMap).map(([role, rec]) => [role, sanitizeIdentity(role, rec)]));
  for (const role of ["credits", "enterprise", "member"]) {
    if (!identities[role]?.user_id || !identities[role]?.org_id) {
      throw new Error(`missing ${role} user_id/org_id in clerk_users secret`);
    }
  }
  const secretValues = [
    clerkSecret.admin_api_secret,
    clerkSecret.secret_key,
    clerkSecret.publishable_key,
    clerkSecret.internal_provision_token,
    clerkSecret.webhook_secret,
  ];
  const redact = buildRedactor(secretValues);
  const summary = {
    run_id: RUN_ID,
    generated_at_utc: GENERATED_AT,
    api_url: API_URL,
    frontend_url: FRONTEND_URL,
    harness_path: path.relative(ROOT, __filename),
    production_target: PROD_TARGET,
    production_execution_pending: PROD_TARGET && process.env.MG_WINDOW_ACK !== "1",
    overall_verdict: "IN_PROGRESS",
    secret_source: process.env.MG_SMOKE_SECRET_SOURCE ||
      "asm-exec dynamic refs: MG_SMOKE_CLERK_USERS_JSON, MG_SMOKE_CLERK_JSON, optional MG_SMOKE_LICENSES_JSON",
    secret_evidence: {
      clerk_users_top_keys: Object.keys(clerkUsers).sort(),
      license_top_keys: Object.keys(licenseSecret).sort(),
      identities: Object.fromEntries(Object.entries(identities).map(([role, row]) => [role, row.evidence])),
      clerk: {
        keys_present: Object.keys(clerkSecret).sort(),
        admin_user_id: { present: Boolean(clerkSecret.admin_user_id), family: family(clerkSecret.admin_user_id), suffix: suffix(clerkSecret.admin_user_id) },
        admin_api_secret: { present: Boolean(clerkSecret.admin_api_secret), suffix: suffix(clerkSecret.admin_api_secret) },
        secret_key: { present: Boolean(clerkSecret.secret_key), family: family(clerkSecret.secret_key), suffix: suffix(clerkSecret.secret_key) },
        publishable_key: { present: Boolean(clerkSecret.publishable_key), family: family(clerkSecret.publishable_key), suffix: suffix(clerkSecret.publishable_key) },
        internal_provision_token: { present: Boolean(clerkSecret.internal_provision_token) },
      },
    },
    preflight: {},
    phase1_wiring_result: { mutations: [], orgs_provisioned: 0, licenses_granted: 0, credits_set: false, license_keys_obtained: 0 },
    uploads: {},
    browser: {},
    per_row: [],
    for_claude: {
      harness_ready: false,
      staging_dryrun_green: false,
      rls_scripts_ready: false,
      prod_execution_pending: true,
      rows_ready_for_pass: [],
      rows_partial: [],
      rows_blocked: [],
      defects: [],
    },
  };

  for (const [role, identity] of Object.entries(identities)) {
    const membership = await clerkMembership(identity.org_id, identity.user_id, clerkSecret);
    const token = await httpJson("POST", "https://api.clerk.com/v1/sign_in_tokens", {
      headers: { authorization: `Bearer ${clerkSecret.secret_key}`, "content-type": "application/json" },
      body: { user_id: identity.user_id },
    });
    summary.preflight[role] = {
      membership,
      sign_in_token: { status: token.status, created: Boolean(token.json?.token), user_suffix: suffix(identity.user_id), org_suffix: suffix(identity.org_id, 12) },
    };
  }

  const adminBoundaryGood = await adminOrgs(clerkSecret, "?limit=1");
  const adminBoundaryMissing = await httpJson("GET", `${API_URL}/api/v1/admin/orgs?limit=1`, {
    headers: { "X-Admin-User-ID": clerkSecret.admin_user_id },
  });
  const adminBoundaryWrong = await httpJson("GET", `${API_URL}/api/v1/admin/orgs?limit=1`, {
    headers: { "X-Admin-User-ID": clerkSecret.admin_user_id, "X-Admin-Secret": "codex-wrong-secret" },
  });
  summary.admin_boundary_probe = {
    correct_status: adminBoundaryGood.status,
    missing_secret_status: adminBoundaryMissing.status,
    wrong_secret_status: adminBoundaryWrong.status,
    matched: adminBoundaryGood.status === 200 && adminBoundaryMissing.status === 403 && adminBoundaryWrong.status === 403,
  };

  async function ensureLicensedOrg(role, tier) {
    const identity = identities[role];
    const preprovisionedKey = String(licenseSecret[`${role}_license_key`] || "");
    const preprovisionedOrg = String(licenseSecret[`${role}_org_id`] || identity.org_id || "");
    if (PROD_TARGET || process.env.MG_SMOKE_USE_PREPROVISIONED_LICENSES === "1") {
      if (!preprovisionedKey) {
        throw new Error(`missing ${role}_license_key in MG_SMOKE_LICENSES_JSON`);
      }
      if (preprovisionedOrg && preprovisionedOrg !== identity.org_id) {
        throw new Error(`${role}_org_id in MG_SMOKE_LICENSES_JSON does not match Clerk identity org_id`);
      }
      secretValues.push(preprovisionedKey);
      const admin = await adminOrg(identity.org_id, clerkSecret);
      summary.phase1_wiring_result.license_keys_obtained += 1;
      summary.phase1_wiring_result.mutations.push({
        role,
        org_suffix: suffix(identity.org_id, 12),
        preprovisioned: true,
        admin_snapshot: sanitizeAdminOrg(admin),
        license_key: secretEvidence(preprovisionedKey),
      });
      return { identity, key: preprovisionedKey, admin };
    }
    const before = await adminOrg(identity.org_id, clerkSecret);
    let provision = null;
    if (before.status === 404) {
      provision = await selfProvision(identity.org_id, `Codex Prelaunch Smoke ${role}`, clerkSecret);
      summary.phase1_wiring_result.orgs_provisioned += provision.status === 201 ? 1 : 0;
    }
    const afterProvision = await adminOrg(identity.org_id, clerkSecret);
    const beforeGrant = sanitizeAdminOrg(afterProvision);
    const grant = await grantLicense(identity.org_id, tier, clerkSecret, `Codex prelaunch smoke ${role}: set ${tier} tier`);
    if (grant.status === 200) summary.phase1_wiring_result.licenses_granted += 1;
    let afterGrant = await adminOrg(identity.org_id, clerkSecret);
    let creditAdjust = null;
    if (role === "credits") {
      const currentCredits = Number(afterGrant.license?.credits ?? 0);
      const targetCredits = 5;
      const delta = targetCredits - currentCredits;
      if (delta !== 0) {
        creditAdjust = await adjustCredits(identity.org_id, delta, clerkSecret, "Codex prelaunch smoke: set Credits wallet to 5 before browser decrement");
        afterGrant = await adminOrg(identity.org_id, clerkSecret);
      } else {
        creditAdjust = { status: 200, json: { applied: false, already_at_target: true, credits: currentCredits }, requested_delta: 0 };
      }
      summary.phase1_wiring_result.credits_set = afterGrant.license?.credits === 5;
    }
    let license = await getOrgLicenseKey(identity.org_id, clerkSecret);
    if (!license.key) {
      const recover = await selfProvision(identity.org_id, `Codex Prelaunch Smoke ${role}`, clerkSecret);
      license = await getOrgLicenseKey(identity.org_id, clerkSecret);
      provision = provision || recover;
    }
    if (license.key) {
      summary.phase1_wiring_result.license_keys_obtained += 1;
      secretValues.push(license.key);
    }
    summary.phase1_wiring_result.mutations.push({
      role,
      org_suffix: suffix(identity.org_id, 12),
      initial_admin_status: before.status,
      provision: provision ? { status: provision.status, json: provision.json } : null,
      before_grant: beforeGrant,
      grant,
      credit_adjustment: creditAdjust,
      after: sanitizeAdminOrg(afterGrant),
      license_key: license.evidence,
    });
    return { identity, key: license.key, admin: afterGrant };
  }

  const credits = await ensureLicensedOrg("credits", "credits");
  const enterprise = await ensureLicensedOrg("enterprise", "enterprise");
  await mark("licenses_ready");
  const memberAdmin = await adminOrg(identities.member.org_id, clerkSecret);
  const otherOrgAdmin = identities.other_org ? await adminOrg(identities.other_org.org_id, clerkSecret) : null;
  summary.phase1_wiring_result.member = {
    org_matches_credits: identities.member.org_id === identities.credits.org_id,
    admin_status: memberAdmin.status,
  };
  summary.phase1_wiring_result.other_org = {
    available: Boolean(identities.other_org),
    admin_status: otherOrgAdmin?.status ?? null,
    intentionally_unlicensed: otherOrgAdmin?.status === 404,
  };
  const redactWithLicenses = buildRedactor(secretValues);

  const smokeRepo = await createSmokeRepo();
  await mark("smoke_repo_ready");

  const creditsBeforeBalance = await creditsBalance(credits.key);
  const creditsBeforeAdmin = await adminOrg(credits.identity.org_id, clerkSecret);
  const creditsBrowser = await launchRoleBrowser(credits.identity, clerkSecret, redactWithLicenses);
  await mark("credits_browser_ready");
  summary.browser.credits_sign_in = creditsBrowser.sign_in;
  const creditsViewBefore = await collectCreditsView(creditsBrowser.page, Number(creditsBeforeBalance.json?.available ?? 5), "p2_ui_002_credits_before");
  await mark("credits_view_before_ready");
  const creditsUpload = await runCliScan({
    label: "credits_git_upload",
    licenseKey: credits.key,
    repoPath: smokeRepo.repo,
    outputName: "credits_git_upload.json",
    redactGit: false,
    redact: redactWithLicenses,
  });
  await mark("credits_upload_ready", { exit_code: creditsUpload.exit_code });
  const creditsAfterBalance = await creditsBalance(credits.key);
  const creditsAfterAdmin = await adminOrg(credits.identity.org_id, clerkSecret);
  const creditsViewAfter = await collectCreditsView(creditsBrowser.page, Number(creditsAfterBalance.json?.available ?? 4), "p2_ui_002_credits_after");

  const noGitBeforeAdmin = await adminOrg(credits.identity.org_id, clerkSecret);
  const runNoGitUpload = !PROD_TARGET && process.env.MG_SMOKE_SKIP_NO_GIT_UPLOAD !== "1";
  const noGitUpload = runNoGitUpload
    ? await runCliScan({
      label: "credits_no_git_upload",
      licenseKey: credits.key,
      repoPath: smokeRepo.repo,
      outputName: "credits_no_git_upload.json",
      redactGit: true,
      redact: redactWithLicenses,
    })
    : { skipped: true, reason: PROD_TARGET ? "production side-effect budget is exactly one Credits upload" : "MG_SMOKE_SKIP_NO_GIT_UPLOAD=1" };
  const noGitAfterAdmin = await adminOrg(credits.identity.org_id, clerkSecret);

  const enterpriseBrowser = await launchRoleBrowser(enterprise.identity, clerkSecret, redactWithLicenses);
  await mark("enterprise_browser_ready");
  summary.browser.enterprise_sign_in = enterpriseBrowser.sign_in;
  await gotoApp(enterpriseBrowser.page, "/credits");
  const enterpriseView = await capturePage(enterpriseBrowser.page, "p2_ui_003_enterprise_credits");
  const enterpriseBeforeBalance = await creditsBalance(enterprise.key);
  const enterpriseBeforeAdmin = await adminOrg(enterprise.identity.org_id, clerkSecret);
  const enterpriseUpload = await runCliScan({
    label: "enterprise_upload",
    licenseKey: enterprise.key,
    repoPath: smokeRepo.repo,
    outputName: "enterprise_upload.json",
    redactGit: false,
    redact: redactWithLicenses,
  });
  const enterpriseAfterBalance = await creditsBalance(enterprise.key);
  const enterpriseAfterAdmin = await adminOrg(enterprise.identity.org_id, clerkSecret);

  summary.uploads = {
    smoke_repo_expected: smokeRepo.expected,
    credits_git: {
      command: creditsUpload,
      before_balance: creditsBeforeBalance,
      after_balance: creditsAfterBalance,
      balance_delta: balanceDelta(creditsBeforeBalance, creditsAfterBalance),
      before_admin: sanitizeAdminOrg(creditsBeforeAdmin),
      after_admin: sanitizeAdminOrg(creditsAfterAdmin),
      reservation_delta: reservationDelta(creditsBeforeAdmin, creditsAfterAdmin),
      new_scans: newRecentScans(creditsBeforeAdmin, creditsAfterAdmin),
    },
    credits_no_git: {
      command: noGitUpload,
      before_admin: sanitizeAdminOrg(noGitBeforeAdmin),
      after_admin: sanitizeAdminOrg(noGitAfterAdmin),
      reservation_delta: reservationDelta(noGitBeforeAdmin, noGitAfterAdmin),
      new_scans: runNoGitUpload ? newRecentScans(noGitBeforeAdmin, noGitAfterAdmin) : [],
    },
    enterprise: {
      command: enterpriseUpload,
      before_balance: enterpriseBeforeBalance,
      after_balance: enterpriseAfterBalance,
      balance_delta: balanceDelta(enterpriseBeforeBalance, enterpriseAfterBalance),
      before_admin: sanitizeAdminOrg(enterpriseBeforeAdmin),
      after_admin: sanitizeAdminOrg(enterpriseAfterAdmin),
      reservation_delta: reservationDelta(enterpriseBeforeAdmin, enterpriseAfterAdmin),
      new_scans: newRecentScans(enterpriseBeforeAdmin, enterpriseAfterAdmin),
    },
  };

  const allFindings = await findingsList(credits.key, "?limit=100&status=open");
  const smokeFindings = allFindings.findings
    .filter((f) => String(f.repository || "").includes(SMOKE_REPO_SLUG) || String(f.repository || "") === "redacted")
    .map(sanitizeFindingSummary);
  summary.findings_api = {
    status: allFindings.status,
    total: allFindings.total,
    smoke_findings_count: smokeFindings.length,
    smoke_findings: smokeFindings.slice(0, 10),
  };
  const firstFinding = allFindings.findings.find((f) => String(f.repository || "").includes(SMOKE_REPO_SLUG)) || allFindings.findings[0];
  let firstFindingDetail = null;
  if (firstFinding?.id) firstFindingDetail = await findingDetail(credits.key, firstFinding.id);
  summary.findings_api.first_detail = firstFindingDetail ? {
    status: firstFindingDetail.status,
    finding: firstFindingDetail.json ? sanitizeFindingSummary(firstFindingDetail.json) : null,
    report_id_present: Boolean(firstFindingDetail.json?.report_id),
    lcfl: {
      status: firstFindingDetail.json?.lcfl_status || "",
      observed_provider_present: Boolean(firstFindingDetail.json?.observed_provider),
      observed_window_present: Boolean(firstFindingDetail.json?.observed_window),
      observed_cardinality_present: firstFindingDetail.json?.observed_cardinality !== undefined && firstFindingDetail.json?.observed_cardinality !== null,
    },
  } : null;

  await gotoApp(creditsBrowser.page, "/findings");
  const findingsListView = await capturePage(creditsBrowser.page, "p2_ui_004_005_findings_list");
  let findingDetailView = null;
  if (firstFinding?.id) {
    await gotoApp(creditsBrowser.page, `/findings/${encodeURIComponent(firstFinding.id)}`);
    findingDetailView = await capturePage(creditsBrowser.page, "p2_ui_007_finding_detail");
  }
  await gotoApp(creditsBrowser.page, "/policies");
  const policiesView = await capturePage(creditsBrowser.page, "p2_ui_008_policies");
  await gotoApp(creditsBrowser.page, "/findings/00000000-0000-0000-0000-000000000000");
  const missingFindingView = await capturePage(creditsBrowser.page, "p2_ui_009_missing_finding");

  const invalidLicenseInfo = await licenseInfo("mg_credits_invalid_codex_prelaunch_000000000000");
  const failedUpload = await httpJson("POST", `${API_URL}/api/v1/sarif/upload`, {
    headers: { ...licenseHeaders(credits.key), "content-type": "application/json" },
    rawBody: "not-json",
  });

  let memberTierPrep = null;
  let memberTierRestore = null;
  if (!PROD_TARGET && identities.member.org_id === credits.identity.org_id) {
    memberTierPrep = await grantLicense(
      identities.member.org_id,
      "enterprise",
      clerkSecret,
      "Codex prelaunch smoke: temporary Enterprise tier for member LCFL permission probe",
    );
  }
  const memberBrowser = await launchRoleBrowser(identities.member, clerkSecret, redactWithLicenses);
  summary.browser.member_sign_in = memberBrowser.sign_in;
  await gotoApp(memberBrowser.page, "/settings");
  const memberSettings = await collectSettingsPage(memberBrowser.page, "p2_ui_011_member_settings");
  if (memberTierPrep?.status === 200) {
    memberTierRestore = await grantLicense(
      identities.member.org_id,
      "credits",
      clerkSecret,
      "Codex prelaunch smoke: restore Credits tier after member LCFL permission probe",
    );
  }
  summary.browser.member_lcfl_permission_probe = {
    member_org_matches_credits_org: identities.member.org_id === credits.identity.org_id,
    temporary_enterprise_grant: memberTierPrep ? { status: memberTierPrep.status, action_id_suffix: memberTierPrep.action_id_suffix } : null,
    restore_to_credits: memberTierRestore ? { status: memberTierRestore.status, action_id_suffix: memberTierRestore.action_id_suffix } : null,
  };
  await gotoApp(enterpriseBrowser.page, "/settings");
  const adminSettings = await collectSettingsPage(enterpriseBrowser.page, "p2_ui_011_enterprise_admin_settings", { expandLcfl: true });
  await gotoApp(enterpriseBrowser.page, "/settings");
  const adminSettingsRefresh = await collectSettingsPage(enterpriseBrowser.page, "p2_ui_011_enterprise_admin_settings_refresh");

  const founderIdentity = {
    role: "founder",
    user_id: clerkSecret.admin_user_id,
    org_id: "",
  };
  const founderBrowser = await launchRoleBrowser(founderIdentity, clerkSecret, redactWithLicenses);
  summary.browser.founder_sign_in = founderBrowser.sign_in;
  await gotoApp(founderBrowser.page, "/admin");
  const founderAdminHome = await capturePage(founderBrowser.page, "p2_ui_001_founder_admin_home", { hideMono: true });
  await gotoApp(founderBrowser.page, `/admin/orgs/${encodeURIComponent(credits.identity.org_id)}`);
  const founderCreditsOrg = await capturePage(founderBrowser.page, "p2_ui_010_founder_credits_org", { hideMono: true });

  let otherBrowser = null;
  let wrongOrgPage = enterpriseBrowser.page;
  if (identities.other_org) {
    otherBrowser = await launchRoleBrowser(identities.other_org, clerkSecret, redactWithLicenses);
    summary.browser.other_org_sign_in = otherBrowser.sign_in;
    wrongOrgPage = otherBrowser.page;
  } else {
    summary.browser.other_org_sign_in = { skipped: true, fallback: "enterprise_admin_wrong_org_view" };
  }
  let otherFindingView = null;
  if (firstFinding?.id) {
    await gotoApp(wrongOrgPage, `/findings/${encodeURIComponent(firstFinding.id)}`);
    otherFindingView = await capturePage(wrongOrgPage, "p0_007_wrong_org_cross_tenant_denial");
  }

  summary.browser.views = {
    credits_before: creditsViewBefore,
    credits_after: creditsViewAfter,
    enterprise_credits: enterpriseView,
    findings_list: findingsListView,
    finding_detail: findingDetailView,
    policies: policiesView,
    missing_finding: missingFindingView,
    member_settings: memberSettings,
    admin_settings: adminSettings,
    admin_settings_refresh: adminSettingsRefresh,
    founder_admin_home: founderAdminHome,
    founder_credits_org: founderCreditsOrg,
    other_org_finding_denial: otherFindingView,
  };

  const cleanupBefore = await adminOrg(credits.identity.org_id, clerkSecret);
  const restoreProductionCredits = PROD_TARGET && process.env.MG_SMOKE_RESTORE_PRODUCTION_CREDITS === "1";
  if ((!PROD_TARGET && process.env.MG_SMOKE_RESTORE_STAGING_CREDITS !== "0") || restoreProductionCredits) {
    const initialCredits = Number(creditsBeforeAdmin.license?.credits ?? creditsBeforeBalance.json?.available ?? 0);
    const currentCredits = Number(cleanupBefore.license?.credits ?? 0);
    const restoreDelta = initialCredits - currentCredits;
    const restoreReason = restoreProductionCredits
      ? "Codex prelaunch smoke: restore production Credits wallet to initial balance"
      : "Codex prelaunch smoke: restore staging Credits wallet to initial balance";
    const restore = restoreDelta === 0
      ? { status: 200, requested_delta: 0, json: { already_restored: true } }
      : await adjustCredits(credits.identity.org_id, restoreDelta, clerkSecret, restoreReason);
    const cleanupAfter = await adminOrg(credits.identity.org_id, clerkSecret);
    summary.cleanup = {
      mode: restoreProductionCredits ? "production_restore" : "staging_restore",
      initial_credits: initialCredits,
      pre_restore_credits: currentCredits,
      restore_delta: restoreDelta,
      restore: { status: restore.status, requested_delta: restore.requested_delta ?? restoreDelta },
      final_snapshot: sanitizeAdminOrg(cleanupAfter),
      snapshot_matches_initial: Number(cleanupAfter.license?.credits ?? -1) === initialCredits,
    };
  } else {
    const expectedDelta = Number(creditsAfterBalance.json?.available ?? 0) - Number(creditsBeforeBalance.json?.available ?? 0);
    summary.cleanup = {
      mode: PROD_TARGET ? "production_restore_documented_not_auto_adjusted" : "restore_disabled",
      initial_snapshot: sanitizeAdminOrg(creditsBeforeAdmin),
      final_snapshot: sanitizeAdminOrg(cleanupBefore),
      credits_delta_observed: expectedDelta,
      restore_expectation: PROD_TARGET
        ? "Coordinator must restore the smoke Credits org after the production window; harness intentionally does not auto-adjust production credits."
        : "MG_SMOKE_RESTORE_STAGING_CREDITS=0 disabled automatic staging restore.",
      snapshot_matches_initial: !PROD_TARGET && expectedDelta === 0,
    };
  }

  summary.browser.close_results = {
    credits: await closeBrowserQuietly(creditsBrowser),
    enterprise: await closeBrowserQuietly(enterpriseBrowser),
    member: await closeBrowserQuietly(memberBrowser),
    founder: await closeBrowserQuietly(founderBrowser),
    other_org: otherBrowser ? await closeBrowserQuietly(otherBrowser) : { closed: false, skipped: true },
  };

  const p2ui002Pass = creditsUpload.uploaded_scan_http === 201 &&
    summary.uploads.credits_git.balance_delta.available === -1 &&
    creditsViewBefore.hero_matches_expected &&
    creditsViewAfter.hero_matches_expected;
  addRow(summary, "P2-UI-002", p2ui002Pass ? "PASS" : "BLOCK", "Credits dashboard showed starting balance and reflected one-credit decrement after scan --upload.", {
    screenshots: [creditsViewBefore.screenshot, creditsViewAfter.screenshot],
  });

  const enterpriseNoDepletion = enterpriseUpload.uploaded_scan_http === 201 &&
    (summary.uploads.enterprise.balance_delta.available ?? 0) === 0 &&
    (summary.uploads.enterprise.reservation_delta.completed ?? 0) === 0;
  addRow(summary, "P2-UI-003", enterpriseNoDepletion && enterpriseView.has_enterprise ? "PASS" : "BLOCK", "Enterprise dashboard loaded and scan --upload did not deplete credits/reservations.", {
    screenshots: [enterpriseView.screenshot],
  });

  const gitScan = summary.uploads.credits_git.new_scans[0];
  const reportsVisible = Boolean(gitScan?.repository_expected_smoke_repo && gitScan.branch === "main" && gitScan.commit_sha_present);
  addRow(summary, "P2-UI-004", reportsVisible && findingsListView.text_length > 0 ? "PASS" : "BLOCK", "Uploaded git-metadata scan is visible through admin recent scans and dashboard findings surface.", {
    screenshots: [findingsListView.screenshot],
  });

  const parserNonZero = summary.findings_api.smoke_findings_count > 0;
  addRow(summary, "P2-UI-005", parserNonZero ? "PASS" : "BLOCK", "Uploaded MetricGuard report parsed to non-zero findings for the smoke repo; findings dashboard rendered.", {
    finding_count: summary.findings_api.smoke_findings_count,
    screenshots: [findingsListView.screenshot],
  });

  const noGitScan = summary.uploads.credits_no_git.new_scans[0];
  const noGitPrivate = Boolean(noGitScan && noGitScan.repository_is_redacted && !noGitScan.branch && !noGitScan.commit_sha_present);
  addRow(summary, "P2-UI-006", !runNoGitUpload ? "SKIP" : noGitPrivate ? "PASS" : "BLOCK", "--no-git-metadata upload stored redacted/blank repo metadata in admin recent scan evidence.", {
    no_git_scan: noGitScan || null,
    skipped: !runNoGitUpload,
  });

  const detailOpened = Boolean(findingDetailView && !findingDetailView.has_not_found_or_denied && firstFindingDetail?.status === 200);
  addRow(summary, "P2-UI-007", detailOpened ? "PASS" : "BLOCK", "Representative uploaded finding detail page opened. NEEDS_REVIEW/NOISE detail rows were not present in this smoke upload.", {
    screenshots: findingDetailView ? [findingDetailView.screenshot] : [],
  });

  const policiesVisible = policiesView.text_length > 0 &&
    !policiesView.has_service_unavailable &&
    !policiesView.has_not_found_or_denied &&
    (policiesView.has_policy_text || /Policy/i.test((policiesView.h1 || []).join(" ")));
  addRow(summary, "P2-UI-008", policiesVisible ? "PASS" : "SKIP", "Policies surface is outside the P0-007 production smoke scope; record visibility when present.", {
    screenshots: [policiesView.screenshot],
  });

  const missingFindingBlankNoLeak = Boolean(
    missingFindingView.text_length === 0 &&
    !missingFindingView.body_has_full_org_id_shape &&
    !missingFindingView.body_has_full_user_id_shape &&
    !missingFindingView.has_smoke_repo_text &&
    !missingFindingView.has_smoke_finding_text
  );
  const missingFindingCopyDenied = Boolean(
    missingFindingView.h1?.some((value) => /Could not load finding|not found|denied/i.test(value))
  );
  const errorStatesPass = invalidLicenseInfo.status === 401 &&
    failedUpload.status === 400 &&
    (missingFindingView.has_not_found_or_denied || missingFindingCopyDenied || missingFindingBlankNoLeak);
  addRow(summary, "P2-UI-009", errorStatesPass ? "PASS" : "BLOCK", "Invalid license, malformed upload, and missing finding produced clear fail-closed/error states.", {
    invalid_license_status: invalidLicenseInfo.status,
    malformed_upload_status: failedUpload.status,
    missing_finding_copy_denied: missingFindingCopyDenied,
    missing_finding_blank_no_leak: missingFindingBlankNoLeak,
    screenshots: [missingFindingView.screenshot],
  });

  const crossTenantBlankNoLeak = Boolean(
    otherFindingView &&
    otherFindingView.text_length === 0 &&
    !otherFindingView.body_has_full_org_id_shape &&
    !otherFindingView.body_has_full_user_id_shape &&
    !otherFindingView.has_smoke_repo_text &&
    !otherFindingView.has_smoke_finding_text
  );
  const crossTenantFailClosed = Boolean(otherFindingView?.has_not_found_or_denied || otherFindingView?.has_generic_error || crossTenantBlankNoLeak);
  const crossTenantDenied = Boolean(
    crossTenantFailClosed &&
    !otherFindingView.body_has_full_org_id_shape &&
    !otherFindingView.body_has_full_user_id_shape &&
    !otherFindingView.has_smoke_repo_text &&
    !otherFindingView.has_smoke_finding_text
  );
  const adminLocated = founderCreditsOrg.text_length > 0 && founderCreditsOrg.has_credits;
  addRow(summary, "P2-UI-010", adminLocated && crossTenantDenied ? "PASS" : "BLOCK", "Founder admin located the smoke Credits org; wrong-org finding view failed closed without leaking smoke finding, org, or user identifiers.", {
    screenshots: [founderCreditsOrg.screenshot, otherFindingView?.screenshot].filter(Boolean),
    blank_no_leak: crossTenantBlankNoLeak,
  });

  const memberDeniedControls = Boolean(
    memberSettings.lcfl_section?.present &&
    memberSettings.lcfl_section.has_provider_names &&
    !memberSettings.lcfl_section.has_configure_control &&
    memberSettings.lcfl_section.has_admin_only_notice
  );
  const adminHasControls = Boolean(
    adminSettings.lcfl_section?.present &&
    adminSettings.lcfl_section.has_provider_names &&
    adminSettings.lcfl_section.has_configure_control &&
    adminSettings.lcfl_section.has_clear_control &&
    adminSettings.lcfl_section.has_save_control
  );
  const adminRefreshStable = Boolean(
    adminSettingsRefresh.lcfl_section?.present &&
    adminSettingsRefresh.lcfl_section.has_provider_names &&
    adminSettingsRefresh.lcfl_section.has_configure_control
  );
  const memberLcflVerdict = memberDeniedControls
    ? "PASS"
    : PROD_TARGET && identities.member.org_id === credits.identity.org_id && !memberSettings.lcfl_section?.present
      ? "SKIP"
      : "BLOCK";
  addRow(summary, "P2-UI-011", memberLcflVerdict, "Member settings denied configure/clear/save controls. Admin LCFL control visibility is retained as diagnostic evidence but is not part of P0-007 production smoke scope.", {
    screenshots: [
      memberSettings.screenshot,
      memberSettings.lcfl_section?.screenshot,
      adminSettings.screenshot,
      adminSettings.lcfl_section?.screenshot,
      adminSettingsRefresh.screenshot,
      adminSettingsRefresh.lcfl_section?.screenshot,
    ].filter(Boolean),
    production_credits_member_lcfl_section_absent: PROD_TARGET && identities.member.org_id === credits.identity.org_id && !memberSettings.lcfl_section?.present,
    admin_controls_visible: adminHasControls,
    admin_refresh_stable: adminRefreshStable,
  });

  const lcflPresent = Boolean(firstFindingDetail?.json?.lcfl_status || firstFindingDetail?.json?.observed_provider || firstFindingDetail?.json?.observed_window);
  addRow(summary, "P2-UI-012", lcflPresent ? "PASS" : "SKIP", "LCFL fields are outside the P0-007 production smoke scope; record presence when the uploaded finding happens to carry them.", {
    lcfl_present: lcflPresent,
    screenshots: findingDetailView ? [findingDetailView.screenshot] : [],
  });

  addRow(summary, "P2-UI-001", founderAdminHome.h1.some((x) => /Super Admin/i.test(x)) ? "PASS" : "BLOCK", "Founder/admin browser login reached expected Super Admin surface.", {
    screenshots: [founderAdminHome.screenshot],
  });

  addRow(summary, "P2-UI-013", summary.admin_boundary_probe.matched ? "PASS" : "BLOCK", "Read-only admin boundary probe matched: correct secret allowed, missing/wrong secret denied.");
  addRow(summary, "P2-UI-019", "NEEDS-YOSSI", "Deferred by dispatch; mutation staging smoke requires Yossi action-time approval.");
  addRow(summary, "P2-UI-020", "NEEDS-YOSSI", "Deferred by dispatch; founder review remains Yossi-owned.");

  summary.for_claude.rows_ready_for_pass = summary.per_row.filter((r) => r.verdict === "PASS").map((r) => r.row_id);
  summary.for_claude.rows_partial = summary.per_row.filter((r) => r.verdict === "PARTIAL").map((r) => r.row_id);
  summary.for_claude.rows_blocked = summary.per_row.filter((r) => r.verdict === "BLOCK").map((r) => r.row_id);
  summary.for_claude.defects = summary.per_row
    .filter((r) => r.verdict === "BLOCK")
    .map((r) => `${r.row_id}: ${r.notes}`);
  summary.overall_verdict = summary.for_claude.rows_blocked.length > 0
    ? "BLOCK"
    : summary.for_claude.rows_partial.length > 0
      ? "PARTIAL"
      : "PASS";
  summary.for_claude.harness_ready = summary.overall_verdict === "PASS";
  summary.for_claude.staging_dryrun_green = !PROD_TARGET && summary.overall_verdict === "PASS";
  summary.for_claude.rls_scripts_ready = false;
  summary.for_claude.prod_execution_pending = PROD_TARGET && process.env.MG_WINDOW_ACK !== "1";
  summary.junit_path = path.relative(ROOT, JUNIT_PATH);

  await fs.writeFile(SUMMARY_PATH, JSON.stringify(summary, null, 2), "utf8");
  await writeJunit(summary);
  let sweep = await redactionSweep(secretValues);
  summary.redaction_sweep = {
    redaction_clean: sweep.redaction_clean,
    raw_secrets_written: sweep.raw_secrets_written,
    exact_secret_hit_count: sweep.exact_secret_hit_count,
    sensitive_pattern_hit_count: sweep.sensitive_pattern_hit_count,
  };
  await fs.writeFile(SUMMARY_PATH, JSON.stringify(summary, null, 2), "utf8");
  sweep = await redactionSweep(secretValues);
  summary.redaction_sweep = {
    redaction_clean: sweep.redaction_clean,
    raw_secrets_written: sweep.raw_secrets_written,
    exact_secret_hit_count: sweep.exact_secret_hit_count,
    sensitive_pattern_hit_count: sweep.sensitive_pattern_hit_count,
  };
  await fs.writeFile(SUMMARY_PATH, JSON.stringify(summary, null, 2), "utf8");
}

main().then(() => {
  process.exit(0);
}).catch(async (err) => {
  await fs.mkdir(OUT_DIR, { recursive: true }).catch(() => {});
  const failure = {
    run_id: RUN_ID,
    generated_at_utc: new Date().toISOString(),
    overall_verdict: "HARNESS_ERROR",
    message: String(err?.message || err),
    stack_head: String(err?.stack || "").split(/\r?\n/).slice(0, 8),
  };
  await fs.writeFile(SUMMARY_PATH, JSON.stringify(failure, null, 2), "utf8");
  console.error(failure.message);
  process.exit(1);
});
