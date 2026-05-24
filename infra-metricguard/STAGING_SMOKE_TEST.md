# MetricGuard Staging Smoke Test Runbook

**Environment:** `https://dashboard.metricguard.io` / `https://api.metricguard.io`
**Last Updated:** 2026-05-24 (Sprint F)
**Billing model:** Pay-as-you-Go **credits** ($25→$16/scan) + **Enterprise**
($800/mo). New orgs provision on the **credits** tier. Legacy Community/Basic/PRO
tiers and `$999/mo` pricing are **retired** — do not assert them.

> **No secrets in this file.** The previously committed `mg_free_*` smoke license
> key was removed in Sprint F (audit A38-OPS-SEC-001). The automated smoke
> creates and cleans up its own dedicated org/key; never paste a live key here.

---

## 1. Automated smoke (preferred)

The reproducible smoke lives at
[`scripts/smoke/staging_smoke.sh`](scripts/smoke/staging_smoke.sh). It provisions
(or reuses) a **dedicated** smoke org/license, uploads
[`scripts/smoke/fixtures/smoke.sarif.json`](scripts/smoke/fixtures/smoke.sarif.json),
verifies findings + FinOps cost via the API, optionally checks the billing
endpoint, and then **always cleans up** (deletes the smoke report + deactivates
the smoke license) via a `trap`. Evidence (JSON + JUnit, stamped with build SHA +
environment) is written to `scripts/smoke/evidence/` (gitignored).

### Offline self-test (no creds)

```bash
scripts/smoke/staging_smoke.sh --dry-run
```

Validates the fixture is well-formed SARIF and the arg/cleanup logic, with no
network calls. Use this in CI.

### Live run — mode A (pre-provisioned Enterprise/credits smoke key, no DB)

```bash
MG_API_URL=https://api.metricguard.io \
MG_SMOKE_LICENSE_KEY='<enterprise-or-credits smoke key>' \
scripts/smoke/staging_smoke.sh
```

The smoke report is left for the daily retention sweep unless `MG_DB_DSN` is set
(then it is deleted immediately).

### Live run — mode B (full lifecycle: provision + grant + cleanup)

```bash
# Port-forward RDS first if running from a workstation:
kubectl port-forward svc/metricguard-postgres 5433:5432 -n metricguard

MG_API_URL=https://api.metricguard.io \
MG_PROVISION_TOKEN='<X-Internal-Provision-Token>' \
MG_DB_DSN='postgres://mgadmin:***@localhost:5433/metricguard?sslmode=require' \
scripts/smoke/staging_smoke.sh
```

Self-provisions a unique `org_smoke<ts>`, grants it Enterprise (so the upload is
not blocked by a zero credit balance), runs the checks, then deletes the org's
findings/report/license rows.

**Flags:** `--no-billing` skips the billing check (logged); `--dry-run` as above.

**Cleanup semantics:** mode B deletes everything it created. Mode A deletes the
uploaded report only when `MG_DB_DSN` is supplied; otherwise the report ages out
via the SARIF-retention sweep (see OPERATIONS_MANUAL §6). *App-code follow-up
(not Sprint F):* an admin `DELETE /orgs/{id}` / report endpoint would let the
smoke clean up over HTTP without DB access.

---

## 2. Manual UI walkthrough (supplement)

Run after the automated smoke passes, to eyeball the dashboard. Update the result
table at the bottom.

- [ ] `https://dashboard.metricguard.io` renders the marketing landing page.
- [ ] Pricing section shows **Credits** and **Enterprise ($800/mo)** — not
      Community/PRO.
- [ ] Sign-up → Clerk org creation → the Clerk webhook calls
      `POST /api/v1/orgs/provision` and a **credits-tier** license key appears in
      Settings (key shown once; it is stored as `key_hash`, never plaintext).
- [ ] Upload the fixture SARIF with that key (or via the automated smoke) and
      confirm findings + the FinOps monthly-cost estimate render on the
      dashboard.
- [ ] Buy credits via Stripe **test mode** (card `4242 4242 4242 4242`) and
      confirm the credit balance increments; or, for Enterprise, confirm the
      $800/mo checkout/portal flow.
- [ ] `/admin` returns 404 for a non-admin user and the admin views for
      `ADMIN_USER_ID`.

---

## Result Log

| Date (UTC) | Build SHA | Env | Automated result | Tester | Notes |
|------------|-----------|-----|------------------|--------|-------|
|            |           | staging |              |        |       |
