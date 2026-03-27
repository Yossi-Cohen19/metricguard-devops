# MetricGuard v3 — Architecture

## What MetricGuard Is

A FinOps & Observability scanner that detects cardinality explosions, unused metrics, and unbounded trace attributes in codebases. It ships as:

- **Community CLI** (open-source, regex-based rules)
- **PRO CLI** (paid, DFA/SSA engines, economic impact calculator)
- **SaaS Dashboard** (scan results, billing, Jira/Slack integrations)

## Tech Stack

| Layer | Technology | Notes |
|-------|-----------|-------|
| **Frontend** | Next.js 15 (App Router), React 19, TypeScript | `apps/frontend/` |
| **UI System** | shadcn/ui, Tailwind CSS, Radix primitives | Dark mode, HSL CSS variables |
| **Charts** | Recharts (AreaChart, BarChart) | FinOps savings, hotspot viz |
| **Auth** | Clerk (SSO/SAML, org-based RBAC) | `safeAuth()` wrapper for local dev without Clerk keys |
| **API** | Go 1.24, chi router, pgx v5 | `apps/api/` |
| **Database** | PostgreSQL 16 (RDS in prod, Docker locally) | 4 migrations: init, billing, v3 scorecard, enterprise finops |
| **IaC** | OpenTofu + Terragrunt | `infrastructure/modules/` (vpc, eks, rds, iam, kms, waf) |
| **K8s** | EKS 1.31 (AWS) / Kind (local) | Graviton ARM64, AL2023 AMI |
| **GitOps** | ArgoCD App-of-Apps | `deploy/argocd/` |
| **Secrets** | ESO (External Secrets Operator) | LocalStack SecretStore (local), AWS Secrets Manager (prod) |
| **Helm** | 2 charts: metricguard-api, metricguard-frontend | `deploy/charts/` |
| **Billing** | Stripe (Checkout + Customer Portal + Webhooks) | Free tier (10 scans/mo) + PRO ($999/mo) |
| **Integrations** | Jira REST API v3, Slack Incoming Webhooks | Manual + auto-create via DB toggle |
| **CI/CD** | GitHub Actions (OIDC to AWS) | `.github/workflows/` |
| **WAF** | AWS WAFv2 (CRS, SQLi, rate limiting, IP reputation) | `infrastructure/modules/waf/` |
| **Registry** | ECR (prod), localhost:5050 (local via Kind) | ARM64 multi-stage Dockerfiles |

## Monorepo Structure

```
infra-metricguard/
├── apps/
│   ├── api/                    # Go API server
│   │   ├── cmd/server/main.go  # Entry point, DI wiring, route registration
│   │   ├── internal/
│   │   │   ├── config/         # Env-based config loader
│   │   │   ├── handler/        # HTTP handlers (health, license, sarif, findings, billing, integrations, onboarding, baseline, policy)
│   │   │   ├── integration/    # Jira, Slack, Clerk clients + Notifier dispatcher
│   │   │   ├── middleware/     # LicenseAuth, ProGuard, CheckScanLimit, AuditLog
│   │   │   ├── model/         # DB models (Finding, License, SARIF, Team, Baseline, PolicyResult, etc.)
│   │   │   └── parser/        # SARIF parser (extracts findings from raw SARIF into DB)
│   │   ├── migrations/         # SQL migrations (001-004)
│   │   ├── testdata/           # test-sarif.json with 3 v3 findings
│   │   ├── Dockerfile          # Multi-stage, ARM64
│   │   ├── go.mod / go.sum
│   │   └── ...
│   ├── frontend/               # Next.js dashboard
│   │   ├── src/
│   │   │   ├── app/            # App Router pages
│   │   │   │   ├── (auth)/     # sign-in, sign-up (Clerk)
│   │   │   │   ├── (dashboard)/ # overview, teams, policies, findings, findings/[id], settings (each with loading.tsx skeletons)
│   │   │   │   └── api/        # health + proxy routes (jira, integrations)
│   │   │   ├── components/
│   │   │   │   ├── ui/         # shadcn: badge, button, card, tooltip, table, skeleton, tabs, checkbox, switch, progress
│   │   │   │   └── dashboard/  # sidebar, charts, enhanced-findings-table, team-leaderboard-chart, empty-state, jira-button
│   │   │   └── lib/            # utils, roles, auth-helper, api client, server actions
│   │   ├── Dockerfile          # Multi-stage, standalone output
│   │   └── ...
│   └── cli/                    # Scanner CLI (placeholder for engine integration)
├── deploy/
│   ├── argocd/                 # App-of-Apps + child Application manifests
│   ├── charts/                 # Helm charts (metricguard-api, metricguard-frontend)
│   └── manifests/              # NetworkPolicies
├── infrastructure/
│   ├── environments/           # local/, staging/, production/ (env.hcl + terragrunt.hcl per module)
│   └── modules/                # vpc, eks, rds, iam_base, kms, waf
├── scripts/
│   ├── local/                  # kind-config, docker-compose, argocd-install, eso-install, connect-registry
│   └── build-community.sh      # Community edition cross-compile script
├── Makefile                    # local-up, api-build, frontend-build, tofu-*, status, clean-cluster
├── OPERATIONS_MANUAL.md        # Full production runbook (10 sections)
└── SAAS_BUILD_TRACKER.md       # Sprint board + decision log
```

## Data Flow

### Scan Upload (CLI → API → DB)
```
CLI scans repo → generates SARIF report
  → POST /api/v1/sarif/upload (X-License-Key header)
    → LicenseAuth middleware validates key, injects org_id
    → ProGuard middleware injects tier context (50MB limit for PRO, 10MB free)
    → CheckScanLimit rejects if free tier exceeded
    → SARIFHandler stores raw report in sarif_reports table
    → SARIFParser extracts findings from runs[].results[] (single DB transaction):
      - Maps result.properties.metricguard → findings table columns
      - Auto-upserts teams from finding.owner (CODEOWNERS)
      - Matches fingerprints against baselines → marks suppressed
      - Stores policy evaluation results
      - Increments scan_count on license
    → If jira auto-create enabled for org: Notifier fires for critical findings
```

### Dashboard (Browser → Next.js → API)
```
Browser → Next.js Server Component (safeAuth for RBAC)
  → Server-side fetch to Go API (internal cluster DNS)
  → OR client component → /api/proxy/* route → Go API
```

### Auth Flow
```
Browser → Clerk (SSO/SAML) → JWT Session
  → Next.js reads orgId + orgRole from Clerk
  → Server-side calls to Go API use X-License-Key (stored in Clerk org metadata)
  → API validates license key → scopes all data by org_id
```

### Billing Flow
```
Settings page → "Upgrade to PRO" button
  → POST /api/v1/billing/checkout → Stripe Checkout Session
  → Stripe redirects to success URL
  → Stripe webhook (checkout.session.completed) → API updates Clerk org metadata (tier=pro)
  → Subscription deleted webhook → downgrades to free
```

## Database Schema (4 migrations)

### 001_init.sql
- `licenses` — key, org_id, tier, expires_at, active
- `sarif_reports` — raw SARIF JSONB per upload

### 002_billing.sql
- Adds stripe_customer_id, scan_count, scan_limit to licenses
- `integration_configs` — org_id, provider (jira/slack/teams), enabled, config JSONB

### 003_v3_scorecard.sql
- `findings` — enriched from SARIF: rule_id, severity, confidence, DFA trace, code_before/after, remediation_hint, estimated_monthly_cost, metric_cardinality, jira_issue_key

### 004_enterprise_finops.sql
- `teams` — org_id, name (CODEOWNERS handle), display_name. Auto-upserted during SARIF parsing.
- `baselines` — org_id, repository, branch, fingerprints JSONB. For baseline suppression.
- `policy_results` — report_id FK, org_id, policy_hash, passed, violations JSONB. Per-scan policy evaluation.
- ALTER findings: adds fingerprint, owner, suppression_reason, label_name, metric_name, scan_tier, category
- Indexes on fingerprint, owner, report_id+org_id

## API Route Map

| Method | Path | Auth | Tier | Handler |
|--------|------|------|------|---------|
| GET | /healthz | - | - | Liveness |
| GET | /readyz | - | - | Readiness (DB ping) |
| POST | /api/v1/license/validate | - | - | LicenseHandler.Validate |
| POST | /api/v1/webhooks/stripe | Stripe sig | - | BillingHandler.Webhook |
| POST | /api/v1/orgs/provision | - | - | OnboardingHandler.ProvisionOrg |
| POST | /api/v1/sarif/upload | License | Free+PRO | SARIFHandler.Upload (scan-limited) |
| POST | /api/v1/billing/checkout | License | Free+PRO | BillingHandler.CreateCheckout |
| POST | /api/v1/billing/portal | License | Free+PRO | BillingHandler.CreatePortal |
| GET | /api/v1/findings | License | Free+PRO | FindingsHandler.List |
| GET | /api/v1/findings/overview | License | Free+PRO | FindingsHandler.Overview |
| GET | /api/v1/findings/{id} | License | Free+PRO | FindingsHandler.GetByID |
| POST | /api/v1/findings/{id}/jira | License | Free+PRO | FindingsHandler.CreateJiraIssue |
| GET | /api/v1/integrations | License | Free+PRO | IntegrationsHandler.List |
| PUT | /api/v1/integrations/{provider} | License | Free+PRO | IntegrationsHandler.Toggle |
| GET | /api/v1/findings/timeline | License | Free+PRO | FindingsHandler.Timeline (cost aggregates by scan date) |
| GET | /api/v1/findings/by-owner | License | Free+PRO | FindingsHandler.ByOwner (CODEOWNERS leaderboard) |
| GET | /api/v1/findings/by-repository | License | Free+PRO | FindingsHandler.ByRepository (cost breakdown) |
| PATCH | /api/v1/findings/bulk | License | Free+PRO | FindingsHandler.BulkUpdate (suppress/resolve) |
| GET | /api/v1/findings/hotspots | License | PRO-only | FindingsHandler.Hotspots (402 for free) |
| GET | /api/v1/baselines | License | Free+PRO | BaselineHandler.List |
| POST | /api/v1/baselines | License | Free+PRO | BaselineHandler.Upload |
| GET | /api/v1/policies/results | License | Free+PRO | PolicyHandler.Results |

## Kubernetes Architecture (Production Target)

```
Route53 → ALB (WAF attached) → EKS Cluster
                                  ├── metricguard-api (3 replicas, Graviton)
                                  ├── metricguard-frontend (3 replicas, Graviton)
                                  ├── ArgoCD
                                  └── ESO (ClusterSecretStore → AWS Secrets Manager via IRSA)
                                          ↓
                                  RDS PostgreSQL 16 (Multi-AZ, KMS encrypted)
```

## GitHub Repository

`https://github.com/Yossi-Cohen19/MetricGuard.git` (branch: `main`)
