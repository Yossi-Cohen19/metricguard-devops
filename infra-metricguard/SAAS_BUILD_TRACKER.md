# MetricGuard v3 — SaaS Build Tracker

> **Architect:** Yossi | **Contractor:** Claude (Lead Execution)
> **Stack:** OpenTofu + Terragrunt · AWS · EKS/Karpenter · ArgoCD · RDS Postgres · Next.js · Clerk
> **Constraints:** FinOps-first (bootstrapped), Local-dev-first (OrbStack/Kind), SOC2/GDPR-ready

---

## Sprint Board

| # | Sprint | Status | Notes |
|---|--------|--------|-------|
| 1 | Project Initialization & Local EKS Mocking | `[DONE]` | Monorepo, Kind, LocalStack, Terragrunt root, Makefile |
| 2 | FinOps-First IaC & AWS Network Foundation | `[DONE]` | VPC, IAM base, KMS — all approved |
| 3 | Compute & Data (EKS + RDS) | `[DONE]` | EKS, RDS, dependency DAG — all approved |
| 4 | Core SaaS API, License Mgmt & GitOps | `[DONE]` | ArgoCD, ESO, Go API, Helm — approved |
| 5 | Frontend Dashboard & Identity | `[DONE]` | Deployed, verified, Clerk-safe local dev |
| 6 | Monetization & Integrations | `[DONE]` | Stripe, Jira, Slack, local PG — approved |
| 7 | Security Hardening & CI/CD | `[DONE]` | WAF, NetworkPolicies, audit logs, GHA — approved |
|   | **--- PHASE 2: Polish & Engine Integration ---** | | |
| 8 | UI/UX Refine & Core Integration (Part 1) | `[DONE]` | Dashboard redesign, findings detail, v3 engine bridge — approved |
| 9 | PRO Packaging & Live Auth/Billing | `[DONE]` | Pro-Guard, community build, Clerk/Stripe prod, TLS — approved |
| 10 | Production Launch & Runbook | `[PAUSED]` | Ready — awaiting UI overhaul completion |
| 11 | UI/UX Enterprise Overhaul | `[IN PROGRESS]` | shadcn/ui, dark mode, DataTable, recharts |

---

## Decision Log

| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-03-17 | Project kickoff | Initial tracker created |
| 2026-03-17 | Kind + local registry on :5050 | Avoid ECR dependency during dev |
| 2026-03-17 | LocalStack for S3 + SecretsManager | Mock AWS state backend + secrets locally |
| 2026-03-17 | Root terragrunt.hcl env-switch pattern | Single root config, env.hcl per environment |
| 2026-03-17 | NGINX Ingress Controller for Kind | Maps host ports 80/443, mirrors ALB behavior |
| 2026-03-17 | ArgoCD for GitOps deployments | Declarative Helm chart sync, local + prod parity |
| 2026-03-17 | ARM64 platform pin on containers | Prevent Rosetta emulation on M4 |
| 2026-03-17 | use_path_style (not force_path_style) | AWS provider v5 breaking rename |
| 2026-03-17 | Single NAT Gateway (default) | ~$32/mo vs ~$96/mo; toggleable |
| 2026-03-17 | 3 AZs for EKS/RDS HA | Cross-AZ costs managed via topology spread |
| 2026-03-17 | S3 Gateway VPC Endpoint | $0 — avoids NAT charges for S3 traffic |
| 2026-03-17 | VPC Flow Logs off by default | Toggled on for production (SOC2) |
| 2026-03-17 | IRSA factory pattern in iam_base | Map-driven IRSA creation |
| 2026-03-17 | 3 CMKs: rds, eks-secrets, s3 | SOC2/GDPR data-at-rest encryption |
| 2026-03-17 | EKS K8s 1.31 + AL2023 ARM64 AMI | Latest EKS, Graviton-native |
| 2026-03-17 | RDS manage_master_user_password | Secrets Manager managed credentials |
| 2026-03-17 | Go (chi) for API service | Lightweight, stdlib-aligned |
| 2026-03-17 | ArgoCD App-of-Apps pattern | Single root manages all child apps |
| 2026-03-17 | ESO with LocalStack SecretStore | Unified secret injection path |
| 2026-03-17 | Clerk for auth + RBAC | SSO/SAML enterprise ready, org-based RBAC |
| 2026-03-17 | License key in Clerk org metadata | Server-side only, never reaches browser |
| 2026-03-17 | Next.js standalone output mode | Minimal Docker image, no node_modules in runtime |
| 2026-03-17 | Kind node pinned to kindest/node:v1.31.0 | Verified ARM64 multi-arch manifest |
| 2026-03-17 | kubeadm v1beta3 map syntax for Kind | v1beta4 list syntax silently ignored by Kind 0.26 |
| 2026-03-17 | Clerk-safe local dev pattern | safeAuth() + conditional ClerkProvider for dev without Clerk account |
| 2026-03-17 | LocalStack connected to Kind network | ESO/pods can reach LocalStack via Docker network bridge |

---

## Live Platform Status (Local)

| Component | Status | URL |
|-----------|--------|-----|
| Kind Cluster (3 nodes) | Running | — |
| NGINX Ingress | Running | ports 80/443 |
| LocalStack | Running | localhost:4566 |
| ArgoCD | Healthy | http://argocd.local |
| ESO | Running | — |
| Frontend (2 pods) | **Healthy** | http://dashboard.metricguard.local |
| API (2 pods) | Degraded (no DB) | http://api.metricguard.local |

---

## Current Focus

**Sprint 8 — UI/UX Refine & Core Integration (Part 1)**

### Tasks
- [x] DB migration 003: `findings` table with v3 scorecard fields
- [x] Go API: FindingsHandler (List, GetByID, Hotspots, Overview)
- [x] Overview redesign: FinOps Savings Calculator + Cardinality Hotspots chart
- [x] Findings list: Est. Cost + Confidence columns, clickable rows → detail
- [x] `/findings/[id]` detail: metadata grid, DFA trace viz, code diff, Jira button
- [x] Confidence gauge (SVG ring), CodeDiff, HotspotChart components
- [x] Test SARIF data: 3 v3 findings with DFA traces + remediation
- [x] API routes: `/findings`, `/findings/hotspots`, `/findings/overview`, `/findings/{id}`

**Sprint 10 — Production Launch & Runbook (FINAL)**

### Tasks
- [x] Domain: `api.metricguard.io` + `dashboard.metricguard.io` in Helm values
- [x] ACM cert + ALB SSL redirect annotations
- [x] OPERATIONS_MANUAL.md (10 sections, full runbook)
- [x] 9-step launch sequence with exact CLI commands
- [x] Route53 DNS instructions (Alias → ALB)
- [x] GitHub OIDC + IAM role for CI/CD → EKS
- [x] License management SQL (grant/revoke/reset)
- [x] Disaster Recovery procedure (RDS snapshot restore + swap)
- [x] Cost estimate: ~$375/mo with savings levers
- [ ] PAUSED: Awaiting UI overhaul completion

**Sprint 11 — UI/UX Enterprise Overhaul**

### Tasks
- [x] shadcn/ui primitives: Button, Card, Badge, Separator, Tooltip (CVA variants)
- [x] next-themes integration: ThemeProvider, ThemeToggle (dark/light/system)
- [x] CSS variables: full shadcn color system (light + dark tokens)
- [x] tailwindcss-animate plugin + semantic color tokens
- [x] Collapsible sidebar with tooltip nav when collapsed, Clerk-safe
- [x] Sticky header with breadcrumbs + theme toggle
- [x] Overview: shadcn Card stat cards with trend indicators + icons
- [x] Overview: Severity Donut chart (PieChart with center total label)
- [x] Findings: TanStack DataTable (sortable columns, severity filter, pagination)
- [x] Findings detail: shadcn Card layout, Badge severity, Button Jira CTA
- [x] Code diff: react-syntax-highlighter (Prism/oneDark), side-by-side, line numbers
- [x] Auto-detect language from file extension for syntax highlighting
- [x] 12 demo findings for realistic table pagination
- [ ] **PENDING: Architect code review**
