# MetricGuard Staging Smoke Test Runbook

**Environment:** `https://dashboard.metricguard.io` / `https://api.metricguard.io`
**Last Updated:** 2026-03-27

---

## Prerequisites

- A browser (Chrome/Firefox recommended)
- `curl` installed (for CLI integration test)
- A Stripe test card number: `4242 4242 4242 4242` (any future expiry, any CVC)

---

## 1. Landing Page

- [ ] Navigate to `https://dashboard.metricguard.io`
- [ ] Verify the **marketing landing page** renders (not a login page or dashboard)
- [ ] Verify the sticky navbar shows: Features, Pricing, Docs, Log In, Get Started Free
- [ ] Scroll down — verify animated terminal plays the scan simulation
- [ ] Verify the pricing section shows Community ($0) and PRO ($999/mo)
- [ ] Click **"Get Started Free"** — verify redirect to `/sign-up`

---

## 2. Auth & Onboarding

- [ ] On the sign-up page, create a new account (use a test email)
- [ ] After sign-up, Clerk prompts you to **create an organization** — create one (e.g., "Smoke Test Org")
- [ ] Verify you are redirected to `/overview` (the FinOps dashboard)
- [ ] Verify the sidebar shows: Overview, Teams, Policies, Findings, Settings

> **What happened behind the scenes:** Clerk fired a webhook to `POST /api/v1/orgs/provision`, which:
> 1. Generated a `mg_free_*` license key in PostgreSQL
> 2. Wrote the key to Clerk org `public_metadata.metricguard_license_key`

---

## 3. License Key Verification

- [ ] Navigate to **Settings** (`/settings`)
- [ ] In the **PRO License Key** section, verify a real license key is displayed (starts with `mg_free_`)
  - If you see "Generating your license key..." with a spinner, wait ~10 seconds for the Clerk JWT to refresh
  - If you see "No license key found", click **Refresh page** and try again
- [ ] Click the **eye icon** to reveal the full key — copy it for the next step
- [ ] Verify the **Billing** section shows "Current Plan: **Free**" with an "Upgrade to PRO" button
- [ ] Verify the **Integrations** section loads without errors (toggles may show disabled — this is expected without Jira/Slack configured)

---

## 4. CLI Integration — Upload a SARIF Report

Use the license key from Step 3 to upload a dummy SARIF report to the live API.

### 4a. Upload a test SARIF report

```bash
# Replace <YOUR_LICENSE_KEY> with the key copied from Settings
export MG_KEY="mg_free_e0f555641cd3c1482bd9a47b43becee9d585fc9b"

curl -s -X POST https://api.metricguard.io/api/v1/sarif/upload \
  -H "Content-Type: application/json" \
  -H "X-License-Key: $MG_KEY" \
  -d '{
    "repository": "smoke-test/billing-service",
    "commit_sha": "abc123def456",
    "branch": "main",
    "tool_name": "metricguard",
    "report": {
      "$schema": "https://raw.githubusercontent.com/oasis-tcs/sarif-spec/main/sarif-2.1/schema/sarif-schema-2.1.0.json",
      "version": "2.1.0",
      "runs": [{
        "tool": {
          "driver": {
            "name": "metricguard",
            "version": "2.4.0",
            "rules": [{
              "id": "MG-GO-001",
              "shortDescription": { "text": "Unbounded runtime value used as Prometheus label" },
              "properties": { "severity": "critical" }
            }]
          }
        },
        "results": [{
          "ruleId": "MG-GO-001",
          "level": "error",
          "message": { "text": "user_id is an unbounded runtime value used as a Prometheus metric label. This will cause cardinality explosion at scale." },
          "locations": [{
            "physicalLocation": {
              "artifactLocation": { "uri": "internal/metrics/payment.go" },
              "region": { "startLine": 42, "startColumn": 5 }
            }
          }],
          "properties": {
            "metricguard": {
              "category": "DYNAMIC_LABEL_VALUE",
              "metric_name": "payment_transactions_total",
              "label_name": "user_id",
              "estimated_monthly_cost": 4200.00,
              "confidence": 0.94,
              "owner": "@platform-team",
              "fingerprint": "a1b2c3d4e5f6g7h8",
              "scan_tier": "community"
            }
          }
        }]
      }]
    }
  }'
```

- [ ] Verify the response is `201 Created` with a message like: `"report stored, 1 findings extracted (0 suppressed)"`

### 4b. Verify the license validate endpoint

```bash
curl -s -X POST https://api.metricguard.io/api/v1/license/validate \
  -H "Content-Type: application/json" \
  -d "{\"license_key\": \"$MG_KEY\"}"
```

- [ ] Verify response shows `"valid": true`, `"tier": "free"`

---

## 5. Dashboard Verification

- [ ] Navigate to **Overview** (`/overview`)
- [ ] Verify **Total Scans** counter incremented (at least 1)
- [ ] Verify **Open Findings** shows at least 1
- [ ] Verify the **FinOps Impact Calculator** shows an estimated monthly cost > $0

- [ ] Navigate to **Findings** (`/findings`)
- [ ] Verify the finding from the SARIF upload appears in the table:
  - Rule: `MG-GO-001`
  - Severity: `critical`
  - Repository: `smoke-test/billing-service`
  - Location: `internal/metrics/payment.go`
  - Owner: `@platform-team`
  - Est. Cost: `$4,200`

- [ ] Click on the finding row to open the detail view
- [ ] Verify the finding detail page shows the full message and metadata

---

## 6. Billing — Stripe Test Mode Upgrade

> **Note:** This requires Stripe test mode to be configured on staging. If Stripe keys are not yet wired, the upgrade button will show an error toast — skip to Step 7.

- [ ] Navigate to **Settings** (`/settings`)
- [ ] In the Billing section, click **"Upgrade to PRO"**
- [ ] Verify you are redirected to Stripe Checkout (test mode — should show "TEST MODE" banner)
- [ ] Complete the payment using the test card:
  - Card: `4242 4242 4242 4242`
  - Expiry: any future date (e.g., `12/30`)
  - CVC: any 3 digits (e.g., `123`)
  - Name/Address: anything
- [ ] After payment, Stripe redirects back to `/settings?billing=success`
- [ ] Verify you see the **"Confirming your upgrade..."** spinner
- [ ] Wait for the polling to complete (typically 2-10 seconds)
- [ ] Verify the Billing section now shows **"PRO"** with a green checkmark
- [ ] Verify a **"Welcome to MetricGuard PRO!"** toast notification appears
- [ ] Verify the **"Manage Billing"** button is now visible (replaces "Upgrade to PRO")

### 6b. Verify the database was updated

```bash
curl -s -X POST https://api.metricguard.io/api/v1/license/validate \
  -H "Content-Type: application/json" \
  -d "{\"license_key\": \"$MG_KEY\"}"
```

- [ ] Verify response now shows `"tier": "pro"`

---

## 7. Error Boundary Verification

- [ ] Navigate to a non-existent dashboard route (e.g., `/nonexistent`)
- [ ] Verify you see the dashboard error boundary ("Page failed to load") with "Try again" and "Return to Overview" buttons — NOT a white crash screen
- [ ] Verify the sidebar remains visible and functional

---

## 8. Cross-Page Navigation

- [ ] From Overview, click **Teams** — verify the CODEOWNERS Leaderboard loads
- [ ] Click **Policies** — verify the Policy Governance page loads
- [ ] Click **Findings** — verify the findings table loads with the uploaded finding
- [ ] Click **Settings** — verify all sections load (License, Billing, Integrations, RBAC)
- [ ] Click the **MetricGuard** logo in the sidebar — verify navigation works

---

## Result Summary

| Test                           | Status |
| ------------------------------ | ------ |
| Landing page renders publicly  |        |
| Sign-up → Org creation flow    |        |
| License key auto-generated     |        |
| SARIF upload via curl          |        |
| Finding appears in dashboard   |        |
| FinOps cost estimate visible   |        |
| Stripe checkout redirect       |        |
| PRO upgrade confirmation       |        |
| Error boundaries catch crashes |        |
| All dashboard pages load       |        |

**Tested by:** _______________
**Date:** _______________
**Build:** _______________
