# Production IAM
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
  mock_outputs_allowed_terraform_commands = ["init", "validate"]
}

locals {
  # EKS OIDC provider — populated after the production EKS cluster is created,
  # stable for the cluster lifetime. These MUST be filled before IRSA roles can
  # be applied. With both left empty while `irsa_roles` is non-empty,
  # scripts/validate_production_infra.sh fails (fail-closed), and applying IRSA
  # would error in iam_base.
  #
  # Fetch the values after the cluster exists (run from environments/production):
  #   ARN: aws eks describe-cluster --name metricguard-production-eks \
  #          --query 'cluster.identity.oidc.issuer' --output text   # -> https://oidc.eks.../id/XXXX
  #        then the provider ARN is
  #          arn:aws:iam::<ACCOUNT>:oidc-provider/<the issuer host+path without https://>
  #   or:  cd ../eks && terragrunt output -raw oidc_provider_arn
  #        cd ../eks && terragrunt output -raw oidc_provider_url
  #
  # WARNING (learned on staging, 2026-08-04): "stable for the lifetime of the
  # cluster" is literal. DESTROYING and recreating the cluster mints a new OIDC
  # issuer id; these pins then point at a deleted provider and every IRSA role
  # (ESO, ALB controller, API) breaks -- not at apply time, but at runtime with
  # opaque AccessDenied. Hibernating (nodegroup -> 0) is safe; cluster destroy
  # requires refreshing these two values and re-applying this stack BEFORE any
  # platform component is reinstalled. See OPERATIONS_MANUAL.md "Hibernation".
  eks_oidc_provider_arn = "arn:aws:iam::123456789012:oidc-provider/oidc.eks.us-east-1.amazonaws.com/id/OIDCREDACTED0000000000000000002"
  eks_oidc_provider_url = "oidc.eks.us-east-1.amazonaws.com/id/OIDCREDACTED0000000000000000002"

  # AWS account
  aws_account_id = "123456789012"
  aws_region     = "us-east-1"

  # Exact Secrets Manager secrets each workload reads, scoped to the trailing
  # `-*` that covers the 6-char suffix AWS appends to every secret ARN. This
  # replaces the previous broad `metricguard/*` + `rds!*` grants (audit A37-003)
  # so the IRSA blast radius is exactly the secrets in use, nothing more.
  # Keep this list in sync with deploy/charts/*/templates/externalsecret*.yaml.
  app_secret_arns = [
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/stripe-prod-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/jwt-signing-key-prod-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/crypto-prod-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/db-app-credentials-prod-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/db-credentials-prod-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/clerk-prod-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/jira-prod-*",
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:metricguard/slack-prod-*",
    # RDS-managed master secret (auto-rotated). Scoped to the rds!db- family
    # rather than every rds!* secret in the account.
    "arn:aws:secretsmanager:${local.aws_region}:${local.aws_account_id}:secret:rds!db-*",
  ]

}

inputs = {
  eks_oidc_provider_arn = local.eks_oidc_provider_arn
  eks_oidc_provider_url = local.eks_oidc_provider_url

  # GitHub Actions OIDC — CI/CD role for ECR push (NO EKS access)
  github_oidc_enabled      = true
  github_oidc_provider_arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"
  github_repo              = "Yossi-Cohen19/MetricGuard"
  github_ci_ecr_arns = [
    "arn:aws:ecr:${local.aws_region}:${local.aws_account_id}:repository/metricguard-api",
    "arn:aws:ecr:${local.aws_region}:${local.aws_account_id}:repository/metricguard-frontend",
  ]

  irsa_roles = {
    "eso" = {
      namespace       = "external-secrets"
      service_account = "external-secrets"
      policy_arns     = []
      # ESO reads each ExternalSecret by exact remoteRef key, so it needs only
      # GetSecretValue + DescribeSecret on the enumerated secrets. ListSecrets
      # is dropped — it ignores resource scoping (account-wide) and ESO does not
      # enumerate secrets when keys are explicit.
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
      inline_policy_json = file("${get_terragrunt_dir()}/aws_load_balancer_controller_policy.json")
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
