# MetricGuard v3 — Operations Manual

> **Owner:** Platform Team
> **Last Updated:** 2026-03-17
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
- `https://dashboard.metricguard.io` — Customer dashboard
- `https://api.metricguard.io` — API (license validation, SARIF upload, billing)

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
```

### Step 7: Seed Production Secrets in AWS Secrets Manager

```bash
# Stripe keys
aws secretsmanager create-secret --name metricguard/stripe \
  --secret-string '{"secret_key":"sk_live_...","webhook_secret":"whsec_...","pro_price_id":"price_..."}'

# Clerk keys
aws secretsmanager create-secret --name metricguard/clerk \
  --secret-string '{"secret_key":"sk_live_..."}'

# Jira (if configured)
aws secretsmanager create-secret --name metricguard/jira \
  --secret-string '{"base_url":"https://yourco.atlassian.net","email":"...","api_token":"...","project_key":"MG"}'

# Slack (if configured)
aws secretsmanager create-secret --name metricguard/slack \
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

### Grant PRO License to an Organization

```bash
# Connect to the production database
kubectl exec -it deploy/metricguard-api-metricguard-api -n metricguard -- sh

# Or via psql directly (port-forward first):
kubectl port-forward svc/metricguard-postgres 5433:5432 -n metricguard

psql "postgresql://mgadmin:PASSWORD@localhost:5433/metricguard?sslmode=require"
```

```sql
-- Upgrade an org to PRO (manual override)
UPDATE licenses
SET tier = 'pro',
    scan_limit = 999999,
    expires_at = NOW() + INTERVAL '1 year'
WHERE org_id = 'org_XXXXX';

-- Generate a new PRO license key for an org
INSERT INTO licenses (key, org_id, tier, expires_at, active, scan_limit, scan_count)
VALUES (
  'mg_pro_' || encode(gen_random_bytes(20), 'hex'),
  'org_XXXXX',
  'pro',
  NOW() + INTERVAL '1 year',
  true,
  999999,
  0
);

-- View all active licenses
SELECT org_id, tier, scan_count, scan_limit, expires_at
FROM licenses WHERE active = true ORDER BY created_at DESC;

-- Revoke a license
UPDATE licenses SET active = false WHERE org_id = 'org_XXXXX';
```

### Reset Monthly Scan Counter

```sql
-- Reset all free-tier scan counters (run monthly via cron)
UPDATE licenses SET scan_count = 0 WHERE tier = 'free';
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

### Run Migrations

```bash
# Migrations are in apps/api/migrations/
# Apply manually via psql:
psql "$DB_CONNECTION_STRING" -f apps/api/migrations/003_v3_scorecard.sql
```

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

# 2. Roll back the API binary to a build that predates that migration
#    (Helm rollback or ArgoCD app sync to a prior commit). DOWN scripts
#    assume the handler / parser / middleware does NOT reference the
#    column/table being dropped — running the DOWN against the new
#    binary will surface live runtime errors.
kubectl rollout undo deployment/metricguard-api -n metricguard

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

1. Check recent blocks: CloudWatch → `aws-waf-logs-metricguard-production-waf`
2. Temporarily add client IP to allowlist: update `ip_allowlist` in Terragrunt and apply
3. Review the rule that triggered and adjust if false positive

---

## 10. Cost Management

### Estimated Monthly Costs (Bootstrapped Config)

| Resource | Config | Est. Cost |
|----------|--------|-----------|
| EKS Cluster | Control plane | $73 |
| EKS Nodes | 3x t4g.large (Graviton) | ~$180 |
| RDS | db.t4g.medium Multi-AZ | ~$58 |
| NAT Gateway | Single (1 AZ) | ~$32 |
| ALB | 1 ALB | ~$16 |
| S3 + Secrets Manager | Minimal | ~$5 |
| WAF | ~2M requests | ~$11 |
| **Total** | | **~$375/mo** |

### Cost Reduction Levers

- **Savings Plans:** 1-year compute commitment → ~40% savings on EC2/EKS
- **Spot Instances:** Karpenter configured for Spot on async workloads
- **Single NAT:** Already using single NAT (flip `single_nat_gateway=false` for HA when revenue justifies)
- **RDS Reserved:** 1-year reserved instance → ~40% savings
- **Scale to Zero:** ArgoCD can scale replicas to 0 during off-hours via CronJob
