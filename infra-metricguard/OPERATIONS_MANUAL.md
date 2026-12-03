# MetricGuard v3 — Operations Manual

> **Owner:** Platform Team
> **Last Updated:** 2026-06-30
> **Stack:** AWS EKS · ArgoCD · RDS PostgreSQL · Next.js · Go API · Stripe · Clerk

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Launch Sequence (Production Deployment)](#2-launch-sequence)
3. [DNS & SSL Configuration](#3-dns--ssl-configuration)
4. [CI/CD Pipeline](#4-cicd-pipeline)
5. [License Management](#5-license-management)
6. [Database Operations](#6-database-operations)
7. [Disaster Recovery](#7-disaster-recovery)
8. [Monitoring & Alerts](#8-monitoring--alerts)
9. [Incident Response](#9-incident-response)
10. [Cost Management](#10-cost-management)

---

## 1. Architecture Overview

```
                    ┌─────────────────────────────────────────────────────────┐
                    │                     AWS Cloud                           │
                    │                                                         │
  Users ──► Route53 ──► ALB (WAF) ──► EKS Cluster ──► Pods                  │
                    │       │              │              │                    │
                    │       │         ┌────┴─────┐   ┌───┴────┐              │
                    │       │         │ Frontend │   │  API   │              │
                    │       │         │ (Next.js)│   │  (Go)  │              │
                    │       │         └──────────┘   └───┬────┘              │
                    │       │                            │                    │
                    │   ACM Cert                    RDS PostgreSQL            │
                    │                              (Multi-AZ, KMS)           │
                    └─────────────────────────────────────────────────────────┘
```

**Key endpoints:**
- `https://metricguard.io` — Production dashboard
- `https://dashboard.metricguard.io` — Legacy dashboard host, redirects to the production dashboard
- `https://api.metricguard.io` — API (license validation, SARIF upload, billing)
- `https://staging.metricguard.io` / `https://staging-api.metricguard.io` — Staging dashboard and API

**EKS API access:**
- Production EKS is private-only; use VPN/bastion/in-VPC automation for kubectl.
- Staging EKS keeps public access for launch administration, restricted to the
  current admin/VPN egress `/32` in
  `infrastructure/environments/staging/eks/terragrunt.hcl`.

---

## 2. Launch Sequence

### Prerequisites

```bash
# Verify tools are installed
opentofu --version    # >= 1.9.0
terragrunt --version  # >= 0.72.6
kubectl version       # >= 1.31
helm version          # >= 3.17
aws sts get-caller-identity  # Verify AWS auth
```

### Step 1: Update Production Account ID

```bash
# Edit the production env config with your real AWS account ID
vim infrastructure/environments/production/env.hcl
# Set: aws_account_id = "123456789012"
```

### Step 2: Create ECR Repositories

```bash
aws ecr create-repository --repository-name metricguard-api --region us-east-1
aws ecr create-repository --repository-name metricguard-frontend --region us-east-1
```

### Step 3: Request ACM Certificate

```bash
# Request a wildcard cert for *.metricguard.io
aws acm request-certificate \
  --domain-name "*.metricguard.io" \
  --subject-alternative-names "metricguard.io" \
  --validation-method DNS \
  --region us-east-1

# Note the CertificateArn and add the CNAME validation records to Route53
# Then update REPLACE_WITH_ACM_CERT_ARN in both values-production.yaml files
```

### Step 4: Apply Infrastructure (Terragrunt)

```bash
# Plan first — review all resources
cd infrastructure/environments/production
terragrunt run-all plan

# Apply (VPC → IAM + KMS → EKS → RDS, in dependency order)
terragrunt run-all apply
```

Estimated apply time: ~25 minutes (EKS cluster creation: ~15min, RDS: ~10min).

### Step 5: Connect kubectl to Production EKS

```bash
aws eks update-kubeconfig \
  --name metricguard-production-eks \
  --region us-east-1 \
  --alias metricguard-prod
```

### Step 6: Install Platform Components

```bash
# Install AWS Load Balancer Controller (replaces NGINX ingress in prod)
helm repo add eks https://aws.github.io/eks-charts
helm install aws-load-balancer-controller eks/aws-load-balancer-controller \
  -n kube-system \
  --set clusterName=metricguard-production-eks \
  --set serviceAccount.create=true \
  --set serviceAccount.name=aws-load-balancer-controller

# Install External Secrets Operator
helm repo add external-secrets https://charts.external-secrets.io
helm install external-secrets external-secrets/external-secrets \
  -n external-secrets --create-namespace \
  --set installCRDs=true --wait

# Install cert-manager
helm repo add jetstack https://charts.jetstack.io
helm install cert-manager jetstack/cert-manager \
  -n cert-manager --create-namespace \
  --set crds.enabled=true --wait

# Install ArgoCD
kubectl create namespace argocd
kubectl apply -n argocd \
  -f https://raw.githubusercontent.com/argoproj/argo-cd/v2.14.2/manifests/install.yaml

# Retrieve the initial ArgoCD admin password (DO NOT commit the output).
# Rotate it immediately after first login (Settings → Accounts, or
# `argocd account update-password`) and delete the bootstrap secret:
kubectl -n argocd get secret argocd-initial-admin-secret \
  -o jsonpath='{.data.password}' | base64 -d
# (The previously committed `argo-cd-get-key` helper, which left the decoded
#  password in the repo, was removed in Sprint F — never persist this value.)
```

### Step 7: Seed Production Secrets in AWS Secrets Manager

```bash
# Stripe keys
aws secretsmanager create-secret --name metricguard/stripe-prod \
  --secret-string '{"secret_key":"sk_live_...","webhook_secret":"whsec_...","pro_price_id":"price_..."}'

# Clerk keys
aws secretsmanager create-secret --name metricguard/clerk-prod \
  --secret-string '{"secret_key":"sk_live_..."}'

# Jira (if configured)
aws secretsmanager create-secret --name metricguard/jira-prod \
  --secret-string '{"base_url":"https://yourco.atlassian.net","email":"...","api_token":"...","project_key":"MG"}'

# Slack (if configured)
aws secretsmanager create-secret --name metricguard/slack-prod \
  --secret-string '{"webhook_url":"https://hooks.slack.com/services/..."}'

# DB credentials (auto-created by RDS, but seed the ESO mapping)
# The RDS master_user_secret ARN is in the Terragrunt output:
cd infrastructure/environments/production/rds
terragrunt output db_master_user_secret_arn
```

### Step 8: Deploy Applications via Helm

```bash
# Build and push production images
docker buildx build --platform linux/arm64 \
  -t ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com/metricguard-api:v1.0.0 \
  --push apps/api/

docker buildx build --platform linux/arm64 \
  -t ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com/metricguard-frontend:v1.0.0 \
  --push apps/frontend/

# Deploy API
helm upgrade --install metricguard-api deploy/charts/metricguard-api \
  -n metricguard --create-namespace \
  -f deploy/charts/metricguard-api/values-production.yaml \
  --set image.tag=v1.0.0

# Deploy Frontend
helm upgrade --install metricguard-frontend deploy/charts/metricguard-frontend \
  -n metricguard \
  -f deploy/charts/metricguard-frontend/values-production.yaml \
  --set image.tag=v1.0.0

# Apply NetworkPolicies
kubectl apply -f deploy/manifests/network-policies/

# Bootstrap ArgoCD App-of-Apps
kubectl apply -f deploy/argocd/app-of-apps.yaml
```

### Step 9: Verify Deployment

```bash
kubectl get pods -n metricguard
kubectl get ingress -n metricguard
curl -s https://api.metricguard.io/healthz
curl -s https://dashboard.metricguard.io/api/health
```

---

## 3. DNS & SSL Configuration

### Route53 → ALB (Alias Records)

After the ALB is created by the AWS Load Balancer Controller, get its DNS name:

```bash
kubectl get ingress -n metricguard -o jsonpath='{.items[*].status.loadBalancer.ingress[0].hostname}'
```

Then create Route53 records:

| Record | Type | Alias Target |
|--------|------|-------------|
| `api.metricguard.io` | A (Alias) | ALB DNS name |
| `dashboard.metricguard.io` | A (Alias) | ALB DNS name |

**Via AWS CLI:**

```bash
ALB_DNS="k8s-REDACTED.us-east-1.elb.amazonaws.com"
ALB_ZONE="ZREDACTEDZONE2"  # us-east-1 ALB hosted zone ID

aws route53 change-resource-record-sets \
  --hosted-zone-id YOUR_HOSTED_ZONE_ID \
  --change-batch '{
    "Changes": [
      {
        "Action": "UPSERT",
        "ResourceRecordSet": {
          "Name": "api.metricguard.io",
          "Type": "A",
          "AliasTarget": {
            "HostedZoneId": "'$ALB_ZONE'",
            "DNSName": "'$ALB_DNS'",
            "EvaluateTargetHealth": true
          }
        }
      },
      {
        "Action": "UPSERT",
        "ResourceRecordSet": {
          "Name": "dashboard.metricguard.io",
          "Type": "A",
          "AliasTarget": {
            "HostedZoneId": "'$ALB_ZONE'",
            "DNSName": "'$ALB_DNS'",
            "EvaluateTargetHealth": true
          }
        }
      }
    ]
  }'
```

### SSL Certificate Verification

```bash
# Check ACM cert status
aws acm describe-certificate --certificate-arn CERT_ARN \
  --query 'Certificate.Status'
# Should return: "ISSUED"
```

---

## 4. CI/CD Pipeline

### Connecting GitHub Actions to Production EKS

**Step 1: Create OIDC Identity Provider in AWS**

```bash
# GitHub's OIDC thumbprint
THUMBPRINT="6938fd4d98bab03faadb97b34396831e3780aea1"

aws iam create-open-id-connect-provider \
  --url "https://token.actions.githubusercontent.com" \
  --thumbprint-list "$THUMBPRINT" \
  --client-id-list "sts.amazonaws.com"
```

**Step 2: Create IAM Role for GitHub Actions**

```bash
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
GITHUB_ORG="metricguard"  # Your GitHub org/user
GITHUB_REPO="infra-metricguard"

aws iam create-role --role-name metricguard-github-actions \
  --assume-role-policy-document '{
    "Version": "2012-10-17",
    "Statement": [{
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::'$ACCOUNT_ID':oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com"
        },
        "StringLike": {
          "token.actions.githubusercontent.com:sub": "repo:'$GITHUB_ORG'/'$GITHUB_REPO':*"
        }
      }
    }]
  }'
```

Attach policies: `AmazonEKSClusterPolicy`, `AmazonEC2ContainerRegistryPowerUser`, and a custom Terragrunt policy.

**Step 3: Add GitHub Secrets**

| Secret | Value |
|--------|-------|
| `AWS_ACCOUNT_ID` | Your 12-digit AWS account ID |
| `AWS_OIDC_ROLE_ARN` | `arn:aws:iam::ACCOUNT:role/metricguard-github-actions` |

---

## 5. License Management

> **Billing model (current):** Pay-as-you-Go **credits** ($25→$15/scan) and
> **Enterprise** ($750/mo). The legacy `basic`/`pro` tiers are **retired** and
> `mg_pro_*` keys are deprecated (90-day grace, see the `X-MG-Deprecated`
> response header). New orgs are provisioned on the **credits** tier.
>
> **License keys are never stored in plaintext.** Since migration `020c` the API
> writes ONLY `key_hash` (`digest(key,'sha256')` / `license.HashKey()`) plus an
> envelope-encrypted JWT (`jwt_token_enc`); validation looks up by `key_hash`.
> Raw `INSERT INTO licenses (key, …)` recipes no longer work — the `key` column
> is emptied and there is no way to hand-craft a valid hashed key + encrypted
> JWT in SQL. Always create/rotate keys through the API.

### Create a license (new organization)

Keys are minted by the application, not by SQL:

- **Self-serve:** Clerk sign-up → Clerk webhook → `POST /api/v1/orgs/provision`
  mints a credits-tier key, stores `key_hash` + the encrypted JWT, and writes
  the key + tier into Clerk `public_metadata`. This is the only supported way to
  create a brand-new license key.
- **Rotate an existing key:** `POST /api/v1/license/regenerate` (called from the
  dashboard Settings page). It rewrites `key_hash` + `jwt_token_enc` for the org
  and never persists plaintext.

### Grant Enterprise to an existing org (manual override)

Use this only for a comped / sales-negotiated account that is not going through
Stripe. The org's license row already exists from provisioning, so this is a
**tier/limit UPDATE only** — do not touch `key`/`key_hash`/`jwt_token_enc`:

```bash
# Connect to production RDS (port-forward first):
kubectl port-forward svc/metricguard-postgres 5433:5432 -n metricguard
psql "postgresql://mgadmin:PASSWORD@localhost:5433/metricguard?sslmode=require"
```

```sql
-- Promote an org to Enterprise. scan_limit is ignored for enterprise/credits
-- billing but kept non-restrictive for safety.
UPDATE licenses
SET tier        = 'enterprise',
    scan_limit  = 999999,
    expires_at  = NOW() + INTERVAL '1 year',
    active       = true
WHERE org_id = 'org_XXXXX';

-- View all active licenses (note: `key` is intentionally empty; identify by org)
SELECT org_id, org_name, tier, scan_count, scan_limit, expires_at
FROM licenses WHERE active = true ORDER BY created_at DESC;

-- Revoke a license (also revoke its JWT — see §JWT revocation / 018)
UPDATE licenses SET active = false WHERE org_id = 'org_XXXXX';
```

### JWT revocation — paid surface vs validate echo (rank=41)

**Any future admin "revoke JWT" tool MUST rotate `licenses.key_hash` to
be effective on the paid surface — never INSERT into `revoked_jwts`
alone.**

The paid surface (`LicenseAuth` on `/sarif/upload`, `/credits/*`,
`/findings/*`) looks up the calling license by `SHA256(key)` against
`licenses.key_hash`. Once `key_hash` rotates, the old key cannot reach
those routes regardless of whether its JTI lands in `revoked_jwts`. The
`revoked_jwts` row additionally closes the `/license/validate` echo
path so a stolen JWT cannot be probed against `/license/validate`,
which echoes `Valid:true` for any signature-valid, non-expired token
even after a `key_hash` rotation.

In short:
- `key_hash` rotation = binding revocation for the paid surface.
- `revoked_jwts` INSERT = additional closure of the validate-echo
  probe path.

The existing `downgradeToCredits` (`billing.go`) and
`handleSubscriptionUpgrade` (rank=39) do both atomically; any new admin
tool must do the same. A "JTI-only" revoke tool would leave the paid
surface reachable by the rotated-but-not-revoked key.

After a manual tier change, re-sync Clerk metadata so the dashboard reflects it
(the DB is the source of truth, but the UI reads Clerk): trigger a
`POST /api/v1/license/regenerate` for the org, or update the org's
`public_metadata.metricguard_tier` in Clerk.

### Reset Monthly Scan Counter

```sql
-- Reset metered scan counters (run monthly via cron). Credits are consumed
-- per-scan; this resets the rolling scan_count window for metered tiers.
UPDATE licenses SET scan_count = 0 WHERE tier = 'credits';
```

---

## 6. Database Operations

### Connect to Production RDS

```bash
# Get the RDS endpoint
cd infrastructure/environments/production/rds
terragrunt output db_endpoint

# Get credentials from Secrets Manager
aws secretsmanager get-secret-value \
  --secret-id $(terragrunt output -raw db_master_user_secret_arn) \
  --query SecretString --output text | jq .
```

### Pre-Deploy DEK Preflight (mandatory)

No API deploy proceeds without a green preflight. `apps/api/cmd/dek-preflight`
is a read-only binary that answers, before any deploy, the question that took
staging down on 2026-07-22: will the fail-closed migration-044 startup gate
(`cmd/server/secrets.go:backfillLicenseJWTJTIs`) be able to decrypt and verify
every `licenses` row's `jwt_token_enc` under the DEK the target environment
currently holds. That gate runs synchronously before the HTTP listener and
`os.Exit(1)`s if any row fails, so by the time a pod reports the failure the
API is already down. The failure is a property of data at rest, so it is
knowable before the deploy — the preflight is what checks it first.

**Automated gate.** The chart renders `templates/dek-preflight-hook-job.yaml`
as a `pre-install,pre-upgrade` Helm hook (weight `-10`, ahead of the migrate
Job's weight `0`) whenever `dekPreflight.enabled` is `true`. That values flag
is the only gate. The template deliberately does not test `.Release.IsUpgrade`:
ArgoCD renders this chart with `helm template`, where that variable is always
false, so gating on it would produce a hook that reads as present in the
repository and renders never in the GitOps path that actually deploys this
service. The fresh-install case is handled inside the binary instead — against
a database with no `licenses` table it reports `schema_not_initialized` and
exits 0, which is correct under every renderer and for a hand-run as well.
`backoffLimit: 0` and `restartPolicy: Never` mean a non-zero exit aborts the
release outright instead of being retried into a pass; a failed Job is kept
(`hook-delete-policy: before-hook-creation,hook-succeeded`, not `hook-failed`)
so its log stays readable. Read the automated hook's output with:

```bash
kubectl logs job/<hook job name> -n metricguard
# e.g. kubectl logs job/metricguard-api-metricguard-api-dek-preflight-<revision> -n metricguard
```

**Manual run.** Run the same check by hand before any deploy that was not
gated by the Helm hook (e.g. a manual `kubectl apply`, or to check ahead of a
scheduled release window):

```bash
scripts/preflight/run_dek_preflight.sh staging
scripts/preflight/run_dek_preflight.sh production [-o report.json]
```

The script builds the binary for the cluster architecture, runs it inside an
ephemeral pod wired to the same `metricguard-db-credentials` and
`metricguard-integrations` secrets the API pod uses, and never lets the data
key, JWT signing key, or any decrypted secret leave the pod.

**Exit codes** (identical for both the manual script and the Helm hook Job):

| Code | Meaning | Action |
|------|---------|--------|
| `0` | The startup gate would pass. | Safe to deploy. |
| `1` | The startup gate would fail closed. | DO NOT DEPLOY. Resolve the failing `licenses` rows first. |
| `2` | The preflight itself could not run (misconfiguration — bad DSN, missing DEK, etc.). | Treat as DO NOT DEPLOY. Fix the preflight's own configuration before retrying. |

**Enablement state.** `dekPreflight.enabled` ships as `false` in the base
values and must be set to `true` per environment once that environment runs an
API image built at or after the commit that added the binary to
`apps/api/Dockerfile`. Enabling it against an older image produces a hook that
fails with `executable file not found` and blocks every sync, so the order is
load-bearing. Until an environment sets the flag, that environment has no
automated gate and the manual run above is the only protection.

### Repairing an Orphaned Encrypted License Row

When the preflight reports a row in class `key_mismatch_or_corrupt`, its
ciphertext was sealed under key material the environment no longer holds and
its plaintext is unrecoverable. `apps/api/cmd/dek-repair` clears such a row so
the startup gate can boot, and refuses to do anything else:

```bash
scripts/preflight/run_dek_repair.sh staging <org_id>            # dry run
scripts/preflight/run_dek_repair.sh staging <org_id> --confirm  # writes
```

The binary re-proves undecryptability under the live DEK at the instant of the
write and aborts if the row still decrypts, so it cannot destroy recoverable
plaintext. It clears `jwt_token_enc` and `jwt_jti` together — the state the
application's own `/license/refresh` path produces on a decrypt failure —
records the access-reduction gap in `license_revocation_gaps`, and emits an
auditable before/after record carrying ciphertext digests rather than
ciphertext. Every check runs on both paths; without `--confirm` the
transaction is rolled back, so a dry run is a genuine rehearsal.

Drain the writers first. The startup backfill takes
`LOCK TABLE licenses IN SHARE ROW EXCLUSIVE MODE` on every boot, so a
crash-looping API deployment contends with the repair. Suspend the ArgoCD
`automated` sync policy for the window, scale the API deployment to zero, run
the repair, then scale back and restore the sync policy. The repair holds that
same lock for its entire read-verify-write-verify sequence and sets a 15-second
`lock_timeout`, so draining is an operational convenience rather than a
correctness precondition.

Restore the affected organization's entitlement afterwards through the normal
`admin grant-license` path, which re-signs and re-encrypts under the current
DEK.

### Run Migrations

Migrations are baked into the API image under `/migrations/`. The runner globs
`migrations/*.sql` **non-recursively** and applies any file not already in the
`schema_migrations` table, inside a transaction, recording each as it goes. The
`down/` and `pending/` subdirectories are deliberately excluded.

**Apply via the migrate job — not hand-run psql:**

```bash
# Preferred: the chart ships a pre-install/pre-upgrade hook Job
# (templates/migration-job.yaml) that runs `metricguard-api --migrate`. Enable
# it on the deploy so every pending migrations/*.sql is applied before the new
# pods roll:
helm upgrade --install metricguard-api deploy/charts/metricguard-api -n metricguard \
  -f deploy/charts/metricguard-api/values-production.yaml \
  --set migrations.enabled=true --set image.tag=<vX.Y.Z>

# Inspect what has been applied:
psql "$DB_CONNECTION_STRING" -c \
  "SELECT filename, applied_at FROM schema_migrations ORDER BY applied_at"
```

#### Migration matrix (as of 2026-05)

Auto-applied at deploy (`migrations/*.sql`), in order:

| Range | Notes |
|-------|-------|
| `001`–`010` | Base schema, billing, scorecard, finops, credits, JWT, payment_status, coupons, org_name, scan_errors. **No DOWN scripts** — inverse is snapshot restore. |
| `011`–`018` | unique_org_id, label backfill, rotation cooldown, stripe idempotency, baselines unique, schema drift cleanup, sarif retention, jwt revocation. **DOWN scripts present** under `down/`. |
| `019`,`020`,`020b`,`020c` | B-1 secrets-at-rest: `key_hash` add + backfill (019), envelope-encrypt JWT/integration secrets (020), orgs FK (020b), relax legacy plaintext-key constraints (020c). DOWN scripts present. The Go startup backfill (`backfillEncryptedSecrets`) runs synchronously before serving and fails closed. |

**Pending — DO NOT auto-apply** (live in `migrations/pending/`, applied as a
deliberate step after the dependent image is fully rolled out):

| File | Precondition | DOWN |
|------|--------------|------|
| `020d_rls.sql` | Provision the non-BYPASSRLS `metricguard_app` role + the environment-specific app-role secret (`metricguard/staging/db-app-credentials` for staging; `metricguard/db-app-credentials-prod` for production) and roll out the RLS-aware image first. | `pending/020d_rls_down.sql` |
| `021_drop_plaintext_secrets.sql` | New image (reads `key_hash`/`*_enc`) fully rolled out **and** backfill confirmed complete (zero old pods). Applying early causes an auth outage. | **No DOWN script** — recover from snapshot. |

To apply a pending migration: move the file into `migrations/` (or `psql -f` it
directly) and run the migrate job. See `migrations/pending/README.md` for the
exact count-checks before `021`.

### Roll Back a Migration

DOWN scripts for every migration from `011_unique_org_id.sql` onwards
ship under `apps/api/migrations/down/`. Migrations 001–010 predate the
policy — their inverse is "restore from RDS snapshot" (daily snapshots
retained 7 days, plus PITR within the window).

**Mandatory order — application binary first, schema second:**

```bash
# 1. Confirm which migration caused the issue.
psql "$DB_CONNECTION_STRING" -c \
    "SELECT filename, applied_at FROM schema_migrations ORDER BY applied_at DESC LIMIT 5"

# 2. Roll back the API binary to a build that predates that migration.
#    Use the environment-specific release rollback below. DOWN scripts
#    assume the handler / parser / middleware does NOT reference the
#    column/table being dropped — running the DOWN against the new
#    binary will surface live runtime errors.

# 3. Apply the matching DOWN script.
psql "$DB_CONNECTION_STRING" -v ON_ERROR_STOP=1 \
    -f apps/api/migrations/down/018_jwt_revocation_down.sql

# 4. Delete the row from schema_migrations so subsequent re-deploys
#    don't think the migration is already applied.
psql "$DB_CONNECTION_STRING" -c \
    "DELETE FROM schema_migrations WHERE filename = '018_jwt_revocation.sql'"
```

**Known partial-DOWN paths (data loss):**

- `017_sarif_retention_drop_scan_limit_down.sql` — re-adds
  `licenses.scan_limit` but pre-drop per-row values are gone.
  Restore from snapshot if the historical values matter.
- `015_baselines_unique_down.sql` — duplicate rows destroyed by the
  forward dedup are not recoverable.
- `011_unique_org_id_down.sql` — same dedup-rows-gone caveat.
- `012_backfill_label_name_down.sql` — no-op; the forward was a pure
  UPDATE and the inverse is "restore the row to whatever it was",
  which only a snapshot can give you.

For migrations 001–010 (no DOWN scripts), the runbook is:

1. Restore the RDS instance from the snapshot taken before the bad
   migration (see §7 Disaster Recovery).
2. Swap the API connection to the restored instance.
3. Re-apply migrations 001..N-1 against the restored DB (re-running is
   safe — every migration uses `IF NOT EXISTS` / `IF EXISTS` guards).


### Roll Back a Bad Release

Rollback mechanics differ by environment.

- **Staging is Argo-managed.** Do not use `helm rollback` there. The 2026-07-05
  drill proved Helm rollback fights ArgoCD server-side-apply ownership and may
  target stale images because CI/Argo drive tags outside Helm revision history.
- **Production is manual Helm.** Production does not run ArgoCD for these apps,
  so Helm rollback is the production path after ECR tag-retention preflights.

#### Staging: Argo-Native Rollback

Use this for `metricguard-staging`. Preferred steady-state rollback is a Git
revert of the CI values bump on `main`. For an emergency drill or a no-push
operator action, temporarily pin the child Application to the prior synced Git
revision, then pin it back to `main`.

**Preconditions**

```bash
kubectl --context metricguard-staging -n argocd get applications \
  metricguard-apps metricguard-api metricguard-frontend

aws ecr describe-images --repository-name metricguard-api \
  --image-ids imageTag=<prior-api-tag>
aws ecr describe-images --repository-name metricguard-frontend \
  --image-ids imageTag=<prior-frontend-tag>
```

Because the app-of-apps parent owns the child Application specs, pause the
parent while changing a child Application target revision. Unpause it after the
forward sync.

```bash
# API rollback to a prior synced revision, then forward to main.
kubectl --context metricguard-staging -n argocd annotate application \
  metricguard-apps argocd.argoproj.io/skip-reconcile=true --overwrite

kubectl --context metricguard-staging -n argocd patch application metricguard-api \
  --type merge -p '{"spec":{"source":{"targetRevision":"<prior-api-values-commit>"}}}'
kubectl --context metricguard-staging -n argocd annotate application metricguard-api \
  argocd.argoproj.io/refresh=hard --overwrite
kubectl --context metricguard-staging -n metricguard rollout status \
  deployment/metricguard-api-metricguard-api --timeout=10m
curl -fsS https://staging-api.metricguard.io/readyz
curl -fsS https://staging-api.metricguard.io/version

kubectl --context metricguard-staging -n argocd patch application metricguard-api \
  --type merge -p '{"spec":{"source":{"targetRevision":"main"}}}'
kubectl --context metricguard-staging -n argocd annotate application metricguard-api \
  argocd.argoproj.io/refresh=hard --overwrite
kubectl --context metricguard-staging -n metricguard rollout status \
  deployment/metricguard-api-metricguard-api --timeout=10m

kubectl --context metricguard-staging -n argocd annotate application \
  metricguard-apps argocd.argoproj.io/skip-reconcile-
kubectl --context metricguard-staging -n argocd annotate application \
  metricguard-apps argocd.argoproj.io/refresh=hard --overwrite
```

Frontend is the same pattern with `metricguard-frontend` and
`deployment/metricguard-frontend-metricguard-frontend`. The frontend has no
public `/version` endpoint; verify the Deployment image tag plus
`https://staging.metricguard.io/api/health`.

2026-07-05 drill evidence:
`Reports/audits/pre_launch_final/phase4_execution/evidence_20260705_codex_p4_gap_closures/`.
API rollback `v0.2.0-a8d93721 -> v0.2.0-1bfbe12e` reached `/readyz` and
`/version` in 35s; forward to `v0.2.0-a8d93721` took 42s. Frontend rollback
`v0.2.0-a5fcfa94 -> v0.2.0-8d4700c0` reached healthy Deployment plus
`/api/health` in 27s; forward to `v0.2.0-a5fcfa94` took 28s. Final staging
state was `metricguard-apps`, `metricguard-api`, and `metricguard-frontend`
unpaused, `Synced`, and `Healthy`.

#### Production: Helm Rollback

Production is not Argo-managed for app releases. Before rollback, prove the
target Helm revision's image tag still exists in ECR. The 2026-07-05 preflight
checked the last five production Helm revisions for API and frontend; every
referenced tag existed in ECR.

```bash
# API example.
helm --kube-context metricguard-production -n metricguard history metricguard-api
helm --kube-context metricguard-production -n metricguard get manifest \
  metricguard-api --revision <good-revision> | \
  rg '123456789012\.dkr\.ecr\.us-east-1\.amazonaws\.com/metricguard-api:'
aws ecr describe-images --repository-name metricguard-api \
  --image-ids imageTag=<tag-from-manifest>

helm --kube-context metricguard-production -n metricguard rollback \
  metricguard-api <good-revision> --wait --timeout 10m --cleanup-on-fail
kubectl --context metricguard-production -n metricguard rollout status \
  deployment/metricguard-api-metricguard-api --timeout=10m
curl -fsS https://api.metricguard.io/readyz
curl -fsS https://api.metricguard.io/version
```

Frontend uses the same command sequence with `metricguard-frontend`,
`deployment/metricguard-frontend-metricguard-frontend`, and
`https://metricguard.io/api/health`. Production frontend rollback targets must
remain `-liveclerk` image builds.

ECR lifecycle policy currently expires untagged images after 7 days and keeps
the latest 30 `v*` release tags. That covers the last-five-revision preflight
today, but it can eventually expire older rollback tags as releases accumulate.
Set the release-tag retention floor to at least 50 tags per production
repository, or at minimum the larger of 50 and every tag referenced by the last
10 production Helm revisions.

#### Migration-Coupled Rollback

If a release shipped a schema change, order matters: roll back the API binary
first using the environment-specific path above, then apply the matching DOWN
script and delete its `schema_migrations` row. DOWN scripts assume the old
binary is running.

```bash
# 1. Roll the API image back and confirm zero new-image pods remain.
# 2. Apply the matching DOWN script (see "Roll Back a Migration" above) and
#    delete its schema_migrations row.
# 3. Re-run the staging smoke (scripts/staging_smoke.sh) against the env.
```

Special case: a release that depends on a **pending** migration (`020d`/`021`)
should never have shipped without that migration applied first. If it did, roll
the binary back; do not "fix forward" by rushing a pending migration.

#### Secret-Rotation Incident

If a rotated secret broke auth/integrations, restore the prior secret value in
AWS Secrets Manager. ESO re-syncs within its refresh window; Reloader restarts
API and frontend pods automatically. Manual fallback:

```bash
kubectl --context <context> -n metricguard rollout restart deployment
```

After any rollback, verify (`§Quick Health Check`), post status to the customer
status channel, and capture a short postmortem: trigger, blast radius, rollback
steps, RTO, and follow-up.


### Useful Queries

```sql
-- Top 10 orgs by scan volume
SELECT org_id, COUNT(*) as scans
FROM sarif_reports GROUP BY org_id ORDER BY scans DESC LIMIT 10;

-- Total estimated cost across all open findings
SELECT SUM(estimated_monthly_cost) FROM findings WHERE status = 'open';

-- Findings by severity
SELECT severity, COUNT(*) FROM findings
WHERE status = 'open' GROUP BY severity ORDER BY COUNT(*) DESC;
```

---

## 7. Disaster Recovery

### RDS Snapshot Restore

**Step 1: List available snapshots**

```bash
aws rds describe-db-snapshots \
  --db-instance-identifier metricguard-production-pg \
  --query 'DBSnapshots[*].[DBSnapshotIdentifier,SnapshotCreateTime,Status]' \
  --output table
```

**Step 2: Restore from snapshot**

```bash
aws rds restore-db-instance-from-db-snapshot \
  --db-instance-identifier metricguard-production-pg-restored \
  --db-snapshot-identifier rds:metricguard-production-pg-2026-03-17-03-00 \
  --db-instance-class db.t4g.medium \
  --db-subnet-group-name metricguard-production-pg-subnet-group \
  --vpc-security-group-ids sg-XXXXX \
  --no-multi-az \
  --publicly-accessible false
```

**Step 3: Verify and swap**

```bash
# Wait for restoration
aws rds wait db-instance-available \
  --db-instance-identifier metricguard-production-pg-restored

# Update the API to point to the restored instance
# Option A: Rename instances (brief downtime)
aws rds modify-db-instance \
  --db-instance-identifier metricguard-production-pg \
  --new-db-instance-identifier metricguard-production-pg-old \
  --apply-immediately

# Wait, then:
aws rds modify-db-instance \
  --db-instance-identifier metricguard-production-pg-restored \
  --new-db-instance-identifier metricguard-production-pg \
  --apply-immediately

# Option B: Update the K8s secret with the new endpoint
kubectl create secret generic metricguard-db-credentials \
  -n metricguard \
  --from-literal=host=NEW_RDS_ENDPOINT \
  --from-literal=port=5432 \
  --from-literal=dbname=metricguard \
  --from-literal=username=mgadmin \
  --from-literal=password=PASSWORD \
  --dry-run=client -o yaml | kubectl apply -f -

kubectl rollout restart deployment -n metricguard -l app.kubernetes.io/name=metricguard-api
```

### EKS Cluster Recovery

The entire cluster can be rebuilt from IaC:

```bash
cd infrastructure/environments/production
terragrunt run-all apply
```

All application state lives in RDS and Secrets Manager — the EKS cluster is stateless.

### Backup Verification

```sql
-- Check most recent backup
SELECT datname, pg_database_size(datname) as size_bytes
FROM pg_database WHERE datname = 'metricguard';
```

---

## 8. Monitoring & Alerts

### Alerting as code

Alarms are provisioned by the `modules/monitoring` Terraform module and wired
per environment in `environments/<env>/monitoring/terragrunt.hcl` (Sprint F /
audit A38-OPS-NC-001). All alarms route to one on-call SNS topic:

- **On-call routing (fail-closed):** `var.alarm_email` has **no default** and a
  format validation. Production and staging currently route to
  `contact@metricguard.io`; confirm the AWS SNS email subscription before
  relying on alerts.
- **Provisioned alarms:** RDS CPU / free-storage / connections; synthetic
  Route53 health checks + alarms for `api.metricguard.io/healthz` and
  `dashboard.metricguard.io/api/health`; and opt-in ALB 5xx / p99-latency /
  unhealthy-host alarms (set `enable_alb_alarms=true` + `alb_arn_suffix` once the
  AWS Load Balancer Controller has provisioned the ALB — its ARN is not known at
  first apply). The ALB 5xx alarm is the edge signal for SARIF-upload and
  billing-webhook HTTP failures.
- **Apply:** `cd environments/<env>/monitoring && terragrunt apply`.
- **Deferred (app-code follow-up, not in Sprint F):** dedicated billing-webhook
  / SARIF-upload **custom** metrics (success/failure counters) require the API
  to emit them to CloudWatch (or structured logs for a metric filter). Until
  then those paths are covered only at the ALB edge.
- **Logging gap (2026-06-30):** application/container logs are currently
  available through live `kubectl logs` only. There is no committed Container
  Insights / Fluent Bit / CloudWatch Logs forwarding stack for API or frontend
  pods, and live AWS inventory showed no `/aws/containerinsights/*` or
  `/aws/eks/*` application log groups. Before public launch, add a GitOps-managed
  log-forwarder (AWS for Fluent Bit or EKS Container Insights), create
  production/staging application log groups with bounded retention, prove the
  existing API/frontend secret masking survives forwarding, and add metric
  filters or custom metrics for SARIF-upload and billing-webhook failures.

The thresholds below are the human reference; the code in `modules/monitoring`
is the source of truth for what actually pages.

### Key Metrics to Watch

| Metric | Warning | Critical | Where |
|--------|---------|----------|-------|
| API p99 latency | > 500ms | > 2s | ALB Target Group metrics |
| API error rate (5xx) | > 1% | > 5% | CloudWatch ALB metrics |
| RDS CPU | > 70% | > 90% | RDS CloudWatch |
| RDS connections | > 80% max | > 95% max | RDS CloudWatch |
| RDS free storage | < 20% | < 10% | RDS CloudWatch |
| EKS node CPU | > 75% | > 90% | Karpenter/CloudWatch |
| WAF blocked requests | > 100/min | > 500/min | WAF CloudWatch |
| Pod restarts | > 3 in 10min | > 10 in 10min | K8s events |

### Quick Health Check

```bash
# All-in-one status
echo "=== API ===" && curl -s https://api.metricguard.io/healthz
echo "=== Dashboard ===" && curl -s https://dashboard.metricguard.io/api/health
echo "=== Pods ===" && kubectl get pods -n metricguard
echo "=== ArgoCD ===" && kubectl get applications -n argocd
echo "=== RDS ===" && aws rds describe-db-instances \
  --db-instance-identifier metricguard-production-pg \
  --query 'DBInstances[0].DBInstanceStatus'
```

---

## 9. Incident Response

### API is Down (503/502)

1. Check pod status: `kubectl get pods -n metricguard`
2. Check pod logs: `kubectl logs -n metricguard -l app.kubernetes.io/name=metricguard-api --tail=50`
3. Check DB connectivity: `kubectl exec -it deploy/metricguard-api-metricguard-api -n metricguard -- wget -qO- http://localhost:8080/readyz`
4. Force restart: `kubectl rollout restart deployment -n metricguard -l app.kubernetes.io/name=metricguard-api`

### Database is Unreachable

1. Check RDS status: `aws rds describe-db-instances --db-instance-identifier metricguard-production-pg`
2. Check Security Group rules allow EKS node SG on port 5432
3. Check RDS Performance Insights for connection saturation
4. If RDS is down: initiate snapshot restore (Section 7)

### WAF Blocking Legitimate Traffic

> **WAF attachment state (2026-06-30):** production and staging both have
> regional WebACLs created by `environments/<env>/waf/terragrunt.hcl`. The ALB
> association is driven by the Helm ingress annotation
> `alb.ingress.kubernetes.io/wafv2-acl-arn` in the API and frontend values files,
> so keep those values in sync with the WAF stack outputs.

Per environment:

- **Production:** `metricguard-production-waf`, logs in
  `aws-waf-logs-metricguard-production-waf`.
- **Staging:** `metricguard-staging-waf`, logs in
  `aws-waf-logs-metricguard-staging-waf`.

If WAF is blocking legitimate traffic:

1. Confirm the WebACL + log group name: `aws wafv2 list-web-acls --scope REGIONAL`
   then `aws wafv2 get-logging-configuration --resource-arn <web-acl-arn>`.
2. Inspect sampled blocked requests in that log group / `get-sampled-requests`.
3. Temporarily add the client IP to `ip_allowlist` in the env's WAF Terragrunt
   and apply.
4. Review the triggering managed-rule and adjust if it is a false positive.

---

## 10. Cost Management

### Estimated Monthly Costs (Bootstrapped Config)

| Resource | Config | Est. Cost |
|----------|--------|-----------|
| EKS Cluster | Control plane | $73 |
| Production EKS nodes | 2x On-Demand Graviton baseline (`t4g.large` / `m7g.medium`) | ~$120 |
| Staging EKS nodes | 1-2x Spot Graviton baseline (`t4g.medium` / `t4g.large` / `m6g.large` / `m7g.large`) | variable, lower than On-Demand |
| RDS | db.t4g.medium Multi-AZ | ~$58 |
| NAT Gateway | Single (1 AZ) | ~$32 |
| ALB | 1 ALB | ~$16 |
| S3 + Secrets Manager | Minimal | ~$5 |
| WAF | ~2M requests | ~$11 |
| **Total** | | **~$375/mo** |

### Cost Reduction Levers

- **Savings Plans:** 1-year compute commitment → ~40% savings on EC2/EKS
- **Spot Instances:** staging baseline node group is Spot; keep production baseline On-Demand and add Spot only for burst/async capacity after launch stabilization.
- **ECR lifecycle:** production ECR repositories expire untagged images after 7 days and retain the latest 30 `v*` image tags.
- **Single NAT:** Already using single NAT (flip `single_nat_gateway=false` for HA when revenue justifies)
- **RDS Reserved:** 1-year reserved instance → ~40% savings
- **Scale to Zero:** ArgoCD can scale replicas to 0 during off-hours via CronJob

### Hibernation (full-platform cost stop)

**Update 2026-08-08 (evening): staging re-hibernated — SOFT this time.**
Same-day wake proved the full stack green (all apps Synced/Healthy on
v0.2.0-de6b53c0, WAF associated, endpoints 200), then staging was paused
again by scale-to-zero ONLY: nodegroup 0/0 + RDS stopped + autostop schedule
reinstated. The cluster, ArgoCD (+ repo credential), ESO, ALB, WAF, and DNS
all remain live, so **waking staging is now the same ~15-min procedure as
production** (delete its autostop schedule, start the DB, scale the
nodegroup to min 1 / desired 2 — everything reschedules and the existing
ALB/DNS just work; endpoints 503 while parked is expected). The half-day
rebuild runbook below applies ONLY after a full teardown. Production
remains hibernated. Original state as of 2026-08-04: BOTH environments
were hibernated. Run rate dropped
from ~$500/mo to ~$270-290/mo (the remainder is 2 EKS control planes, 2 NAT
gateways, the production ALB, and storage/KMS/Secrets/Route53).

| | Production | Staging |
|---|---|---|
| EKS control plane | up (v1.35) | up (v1.35, **recreated 2026-08-04** — new OIDC issuer `OIDCREDACTED0000000000000000003...`) |
| Nodegroup | min/desired 0 | min/desired 0 |
| RDS | `stopped` | `stopped` (restored from `metricguard-staging-pg-hibernate-20260803`) |
| ALB | **kept** (DNS aliases stay valid) | deleted — `staging`/`staging-api` DNS is dangling |
| WAF / monitoring | intact (alarms will show ALARM while hibernated) | destroyed |
| In-cluster software | full stack, scaled to 0 nodes | **only** aws-load-balancer-controller; NO ESO / ArgoCD / apps |

**RDS 7-day auto-restart is neutralized by `scripts/rds_autostop.sh`** — AWS
force-starts any stopped instance after 7 days, silently resuming billing. The
script installs one EventBridge Scheduler schedule per DB (universal SDK target
calling `rds:StopDBInstance` daily at 06:00 UTC; no Lambda). `install` /
`status` / `uninstall`. **If you delete these schedules without waking the
DBs, both resume billing within a week.**

#### Waking production (~15 min)

Production hibernated by scale-to-zero only — no identities, secrets, or DNS
changed. Order matters: DB before nodes, schedules removed first.

```bash
# 1. Remove the auto-stop schedule (or it re-stops the DB at 06:00 UTC)
aws scheduler delete-schedule --name metricguard-rds-autostop --region us-east-1
# 2. Start the DB and wait for `available`
aws rds start-db-instance --db-instance-identifier metricguard-production-pg
# 3. Scale nodes back
aws eks update-nodegroup-config --cluster-name metricguard-production-eks \
  --nodegroup-name metricguard-production-eks-baseline-v2 \
  --scaling-config minSize=2,maxSize=4,desiredSize=2
# 4. Verify: pods Ready, ESO synced, https://api.metricguard.io/healthz
```

The RDS master secret, OIDC provider, ALB, and DNS were untouched — nothing
needs reconfiguration.

#### Waking staging (half-day; it is a REBUILD, not a resume)

The staging cluster was destroyed and recreated, so its wake includes the
platform bootstrap that production never lost. Already done during the
2026-08-04 rebuild (do NOT redo): IRSA OIDC re-pin to `OIDCREDACTED0000000000000000003...`,
`engine_version = "16.13"` pin, new managed-secret ARN in BOTH
`values-staging.yaml` and `staging/iam/terragrunt.hcl`, ALB controller
installed with its IRSA annotation.

```bash
# 1. Allowlist your current /32 in staging/eks/terragrunt.hcl (it churns; prune
#    the stale "REMOVE AFTER LAUNCH" entries while there) and terragrunt apply.
# 2. Delete the staging auto-stop schedule, start metricguard-staging-pg (as above).
# 3. Scale the nodegroup up (metricguard-staging-eks-baseline-spot, min 1 desired 2).
# 4. Install ESO -- the IRSA annotation is REQUIRED and absent from the Launch
#    Sequence sec.2 helm commands:
helm upgrade --install external-secrets external-secrets/external-secrets \
  -n external-secrets --create-namespace --set installCRDs=true \
  --set-string 'serviceAccount.annotations.eks\.amazonaws\.com/role-arn=arn:aws:iam::123456789012:role/metricguard-staging-irsa-eso' \
  --wait
# 5. Install ArgoCD (sec.2 step 6). The repo is PRIVATE: create the repo
#    credential first (token lives in metricguard/staging/github-token):
#      kubectl -n argocd create secret generic repo-metricguard \
#        --from-literal=type=git --from-literal=url=<repo .git URL> \
#        --from-literal=username=git --from-literal=password=<token>
#      kubectl -n argocd label secret repo-metricguard argocd.argoproj.io/secret-type=repository
#    Then the STAGING app-of-apps:
kubectl apply -f deploy/argocd/app-of-apps.yaml     # apps/ = staging; apps-production/ = prod
# 5b. FRESH-CLUSTER ONLY -- break the api chart's bootstrap deadlock: its
#     PreSync hooks (dek-preflight, migrate) reference the ServiceAccount and
#     ESO-materialized secrets that the chart only creates AFTER hooks pass.
#     On a cluster that has never synced, pre-create them from the chart's own
#     templates so ArgoCD adopts identical resources:
#       helm template metricguard-api deploy/charts/metricguard-api \
#         -f deploy/charts/metricguard-api/values-staging.yaml -n metricguard \
#         --show-only templates/serviceaccount.yaml \
#         --show-only templates/cluster-secret-store.yaml \
#         --show-only templates/externalsecret.yaml \
#         --show-only templates/externalsecret-integrations.yaml | kubectl -n metricguard apply -f -
# 6. After the Ingress mints the new ALB: refresh the hostnames in
#    staging/dns/terragrunt.hcl (additional_*_alb_dns_name) + apply; then
#    refresh alb_name/alb_target_groups in staging/monitoring/terragrunt.hcl
#    and apply monitoring + waf if wanted (both skipped in hibernation).
# 7. Reinstall the staging auto-stop schedule only if re-hibernating.
```

#### Traps learned the hard way (2026-08-03/04 hibernation)

1. **EKS cluster destroy kills its OIDC issuer.** Every IRSA trust policy then
   points at a deleted provider; installs succeed, runtime gets AccessDenied.
   Both `*/iam/terragrunt.hcl` files hardcode the issuer id — refresh + apply
   iam BEFORE installing any platform component on a recreated cluster.
2. **The RDS managed master secret dies with the instance.** `rds!db-...` ARNs
   are per-instance. After any recreate, update the ARN in
   `values-staging.yaml` (`db.passwordSecretKey`) AND `staging/iam` ESO/api
   policy resources, or ESO fails on the password with AccessDenied.
3. **`modules/rds` has no `snapshot_identifier`** — a plain apply builds an
   EMPTY database. Restore path: targeted apply of subnet/param/security
   groups → `aws rds restore-db-instance-from-db-snapshot` → re-enable
   `--manage-master-user-password` (restores don't carry it) → `terragrunt
   import aws_db_instance.this <id>` → plan until clean.
4. **`skip_final_snapshot = true` for non-production** ([modules/rds/main.tf:142](infrastructure/modules/rds/main.tf#L142)):
   destroying staging RDS keeps NOTHING unless you snapshot manually first.
5. **`engine_version` drifts under auto-minor-upgrade.** Module default 16.6
   vs live 16.13 makes every plan a downgrade RDS refuses. Pin the live
   version in the env terragrunt (staging + production both pinned 16.13).
6. **The ALB controller mints a new hostname per Ingress recreation.**
   `staging/dns` and `staging/monitoring` hardcode it; both carry STALE
   markers pointing at the refresh procedure.
7. **`staging/dns` owns the metricguard.io ZONE + production's records.** A
   blanket `run-all destroy` on staging deletes production DNS and the zone
   (registrar NS delegation lost). Always exclude `dns` from staging destroys.
8. **Stopped RDS auto-restarts after 7 days** — covered by rds_autostop.sh.
9. **The api chart deadlocks on a FRESH cluster** (found at the 2026-08-08
   staging wake): PreSync hooks need the ServiceAccount + ESO secrets that
   only deploy after hooks succeed. Worked historically because clusters had
   synced before. Wake step 5b is the bootstrap; the durable fix (hook-weight
   the SA/store/ExternalSecrets ahead of the preflight hooks) is open.
10. **`rds_autostop.sh install` is not safely scopeable per-DB** (found at the
    2026-08-19 staging re-park). `MG_HIBERNATE_DBS` scopes the schedules AND
    the *shared* inline policy `metricguard-rds-autostop-policy` on role
    `metricguard-rds-autostop-scheduler`. Installing for staging alone to
    "avoid touching production" rewrites that policy down to staging's ARN,
    leaving production's `metricguard-rds-autostop` schedule in place but
    unable to call `rds:StopDBInstance` — the 7-day force-start then resumes
    prod billing silently, surfacing only as a scheduler AccessDenied. Always
    run `install` unscoped, then verify both ARNs are present:
    ```bash
    aws iam get-role-policy --role-name metricguard-rds-autostop-scheduler \
      --policy-name metricguard-rds-autostop-policy \
      --query 'PolicyDocument.Statement[0].Resource'
    ```
