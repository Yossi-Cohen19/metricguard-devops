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

locals {
  # EKS OIDC provider (populated after cluster creation, stable for cluster lifetime)
  eks_oidc_provider_arn = "arn:aws:iam::123456789012:oidc-provider/oidc.eks.us-east-1.amazonaws.com/id/OIDCREDACTED0000000000000000001"
  eks_oidc_provider_url = "oidc.eks.us-east-1.amazonaws.com/id/OIDCREDACTED0000000000000000001"

  # AWS account
  aws_account_id = "123456789012"
  aws_region     = "us-east-1"
}

inputs = {
  eks_oidc_provider_arn = local.eks_oidc_provider_arn
  eks_oidc_provider_url = local.eks_oidc_provider_url

  # GitHub Actions OIDC — CI/CD role for ECR push (NO EKS access)
  github_oidc_enabled = true
  github_repo         = "Yossi-Cohen19/MetricGuard"
  github_ci_ecr_arns  = [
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
              "secretsmanager:ListSecrets",
              "secretsmanager:DescribeSecret"
            ]
            Resource = [
              "arn:aws:secretsmanager:us-east-1:123456789012:secret:metricguard/*",
              "arn:aws:secretsmanager:us-east-1:123456789012:secret:rds!*"
            ]
          }
        ]
      })
    }

    "alb-controller" = {
      namespace       = "kube-system"
      service_account = "aws-load-balancer-controller"
      policy_arns     = []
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
            Resource = [
              "arn:aws:secretsmanager:us-east-1:123456789012:secret:metricguard/*",
              "arn:aws:secretsmanager:us-east-1:123456789012:secret:rds!*"
            ]
          }
        ]
      })
    }
  }
}
