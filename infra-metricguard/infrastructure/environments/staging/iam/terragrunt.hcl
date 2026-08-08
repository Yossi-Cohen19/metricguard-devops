# Staging IAM
# NOTE: IRSA roles require EKS OIDC values. Since EKS depends on IAM (for
# cluster/node roles), we cannot use a dependency block (circular). Instead,
# OIDC values are resolved from EKS state after initial cluster creation.
# These values are stable for the lifetime of the cluster.
include "root" {
  path = find_in_parent_folders("root.hcl")
}

terraform {
  source = "../../../modules/iam_base"
}

dependency "kms" {
  config_path = "../kms"
  mock_outputs = {
    key_arns = {
      rds = "arn:aws:kms:us-east-1:000000000000:key/mock"
    }
  }
}

locals {
  # EKS OIDC provider (populated after cluster creation, stable for cluster lifetime).
  # "Lifetime of the cluster" is literal: destroying and recreating the cluster
  # mints a NEW OIDC issuer id, and every IRSA role below keeps trusting the old
  # provider until these two values are refreshed and this stack is re-applied.
  # The symptom is not a failed apply -- ESO and the ALB controller install
  # cleanly and then fail at runtime with opaque AccessDenied. Refresh with:
  #   aws eks describe-cluster --name metricguard-staging-eks --region us-east-1 \
  #     --query 'cluster.identity.oidc.issuer' --output text
  # Updated 2026-08-04 after the cost-hibernation teardown/rebuild
  # (was .../OIDCREDACTED0000000000000000001).
  eks_oidc_provider_arn = "arn:aws:iam::123456789012:oidc-provider/oidc.eks.us-east-1.amazonaws.com/id/OIDCREDACTED0000000000000000003"
  eks_oidc_provider_url = "oidc.eks.us-east-1.amazonaws.com/id/OIDCREDACTED0000000000000000003"

  # AWS account
  aws_account_id = "123456789012"
  aws_region     = "us-east-1"

  # Staging Secrets Manager ARNs used by the rendered staging ExternalSecrets.
  # Keep this in sync with deploy/charts/* staging values. Staging secrets live
  # under `metricguard/staging/*`; production stays on `metricguard/*-prod`.
  app_secret_arns = [
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/staging/db-credentials-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/staging/stripe-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/staging/jwt-signing-key-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/staging/crypto-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/staging/clerk-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/staging/jira-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/staging/slack-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/staging/github-token-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/staging/db-app-credentials-*",
    # RDS-managed master user secret for metricguard-staging-pg.
    # This ARN changes every time the instance is recreated (the managed secret
    # dies with the instance). Keep it in sync with BOTH:
    #   deploy/charts/metricguard-api/values-staging.yaml (db.passwordSecretKey)
    #   aws rds describe-db-instances --db-instance-identifier metricguard-staging-pg \
    #     --query 'DBInstances[0].MasterUserSecret.SecretArn'
    # Updated 2026-08-08 after the hibernation rebuild-from-snapshot
    # (was rds!db-REDACTED, deleted with the old instance).
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:rds!db-REDACTED",
  ]
}

inputs = {
  eks_oidc_provider_arn = local.eks_oidc_provider_arn
  eks_oidc_provider_url = local.eks_oidc_provider_url

  # GitHub Actions OIDC — CI/CD role for ECR push (NO EKS access)
  github_oidc_enabled = true
  github_repo         = "Yossi-Cohen19/MetricGuard"
  github_ci_ecr_arns = [
    "arn:aws:ecr:${local.aws_region}:${local.aws_account_id}:repository/metricguard-api",
    "arn:aws:ecr:${local.aws_region}:${local.aws_account_id}:repository/metricguard-frontend",
  ]

  irsa_roles = {
    "eso" = {
      namespace       = "external-secrets"
      service_account = "external-secrets"
      policy_arns     = []
      inline_policy_json = jsonencode({
        Version = "2012-10-17"
        Statement = [
          {
            Effect = "Allow"
            Action = [
              "secretsmanager:GetSecretValue",
              "secretsmanager:DescribeSecret"
            ]
            Resource = local.app_secret_arns
          },
          {
            Effect = "Allow"
            Action = [
              "kms:Decrypt",
              "kms:DescribeKey"
            ]
            Resource = [
              dependency.kms.outputs.key_arns["rds"]
            ]
            Condition = {
              StringEquals = {
                "kms:CallerAccount" = local.aws_account_id
                "kms:ViaService"    = "secretsmanager.${local.aws_region}.amazonaws.com"
              }
            }
          }
        ]
      })
    }

    "alb-controller" = {
      namespace          = "kube-system"
      service_account    = "aws-load-balancer-controller"
      policy_arns        = []
      inline_policy_json = ""
    }

    "api" = {
      namespace       = "metricguard"
      service_account = "metricguard-api-metricguard-api"
      policy_arns     = []
      inline_policy_json = jsonencode({
        Version = "2012-10-17"
        Statement = [
          {
            Effect = "Allow"
            Action = [
              "secretsmanager:GetSecretValue",
              "secretsmanager:DescribeSecret"
            ]
            Resource = local.app_secret_arns
          },
          {
            Effect = "Allow"
            Action = [
              "kms:Decrypt",
              "kms:DescribeKey"
            ]
            Resource = [
              dependency.kms.outputs.key_arns["rds"]
            ]
            Condition = {
              StringEquals = {
                "kms:CallerAccount" = local.aws_account_id
                "kms:ViaService"    = "secretsmanager.${local.aws_region}.amazonaws.com"
              }
            }
          }
        ]
      })
    }
  }
}
