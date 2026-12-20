# MetricGuard — DevOps and platform engineering

MetricGuard is a shift-left FinOps scanner: it finds unbounded runtime values
(user IDs, request IDs, IPs, …) used as metric labels before they reach
production and blow up time-series cardinality and the observability bill.
The product has two halves: a multi-language static-analysis engine, and a SaaS
platform that receives the engine's SARIF uploads and serves a dashboard.

This repository is the **infrastructure and operations half** of the MetricGuard
monorepo, extracted with its commit history. The analysis engine, its tests and
its benchmark corpus are not included. Account IDs, hostnames, VPC/subnet IDs,
AMI IDs, hosted-zone IDs and operator addresses were replaced with
`REDACTED`/`EXAMPLE` placeholders throughout the history; everything else is as
it was committed.

## Layout

| Path | What it is |
|---|---|
| `infra-metricguard/infrastructure/` | OpenTofu/Terragrunt. `modules/` holds the reusable modules (`vpc`, `eks`, `rds`, `kms`, `iam_base`, `waf`, `ecr`, `dns`, `monitoring`); `environments/{local,staging,production}/` hold the per-environment live configuration. |
| `infra-metricguard/deploy/` | Helm charts for the API and the dashboard, ArgoCD `Application` manifests (staging and production app sets), Kubernetes network policies. GitOps: CI bumps the image tag in the chart values and ArgoCD syncs. |
| `infra-metricguard/apps/api/` | Go API (SARIF ingest, findings, licenses, billing webhooks, admin), SQL migrations, migration-safety tooling. |
| `infra-metricguard/apps/frontend/` | Next.js dashboard and marketing site. |
| `infra-metricguard/scripts/` | Local-cluster bootstrap (kind + LocalStack + ESO), CI helpers, pre-flight checks, staging smoke and RLS probes. |
| `infra-metricguard/OPERATIONS_MANUAL.md` | Runbooks: deploy, secrets rotation, database access, migrations, incident procedures, cost management and the full-platform hibernation/wake procedure. |
| `infra-metricguard/memory/architecture.md` | Architecture notes: data flow from CLI upload to dashboard, auth, billing, schema. |
| `infra-metricguard/.github/workflows/main.yml` | SaaS CI/CD: build and push images to ECR via OIDC, bump chart tags. |
| `.github/workflows/` | Monorepo-level workflows: API/frontend deploys, migration-safety lint, release candidate build, release materialisation checks, a rule-gate check. Several reference engine paths that are not part of this extract. |
| `Dockerfile`, `.dockerignore` | Multi-stage image for the engine CLI: Go, .NET, Java and Python stages. |
| `scripts/ec2/` | The scan fleet: launches EC2 shards over a large open-source corpus, ships progress and results through S3, monitors stalls, recovers failed shards, runs canaries and gates. |
| `scripts/factory/`, `factory/` | Release factory: reproducible builds, offline dependency bundles, runner attestations and AMIs, egress policy, leak scan, provenance. |

## Local development

`infra-metricguard/Makefile` drives a local kind cluster with LocalStack,
ingress-nginx and External Secrets (`infra-metricguard/scripts/local/`).
`infra-metricguard/.tool-versions` pins the toolchain and
`infra-metricguard/.envrc.example` shows the expected environment.
