# ============================================================================
# Root Terragrunt Config — MetricGuard v3
# ============================================================================
# - Reads env.hcl from the child environment to determine backend + provider
# - LocalStack S3 for local dev, real AWS S3 for staging/production
# - DRY: all child configs inherit from this via include {}
# ============================================================================

locals {
  # Parse the environment-level config from the nearest env.hcl
  env_config = read_terragrunt_config(find_in_parent_folders("env.hcl"))

  environment    = local.env_config.locals.environment
  aws_region     = local.env_config.locals.aws_region
  aws_account_id = local.env_config.locals.aws_account_id

  # State bucket naming convention
  state_bucket = "metricguard-tfstate-${local.environment}"

  # LocalStack endpoint (only used for local env)
  is_local            = local.environment == "local"
  localstack_endpoint = "http://localhost:4566"

  # Provider content — computed as locals to avoid ternary-heredoc syntax
  provider_local = <<-EOF
    provider "aws" {
      region                      = "${local.aws_region}"
      access_key                  = "test"
      secret_key                  = "test"
      skip_credentials_validation = true
      skip_metadata_api_check     = true
      skip_requesting_account_id  = true

      endpoints {
        s3             = "${local.localstack_endpoint}"
        secretsmanager = "${local.localstack_endpoint}"
        iam            = "${local.localstack_endpoint}"
        sts            = "${local.localstack_endpoint}"
        ec2            = "${local.localstack_endpoint}"
        eks            = "${local.localstack_endpoint}"
        rds            = "${local.localstack_endpoint}"
        kms            = "${local.localstack_endpoint}"
      }
    }
  EOF

  provider_aws = <<-EOF
    provider "aws" {
      region = "${local.aws_region}"

      default_tags {
        tags = {
          Project     = "metricguard"
          Environment = "${local.environment}"
          ManagedBy   = "opentofu"
        }
      }
    }
  EOF
}

# ----------------------------------------------------------------------------
# Remote State — S3 backend (LocalStack for local, real AWS for cloud envs)
# ----------------------------------------------------------------------------
remote_state {
  backend = "s3"

  config = {
    bucket       = local.state_bucket
    key          = "${path_relative_to_include()}/terraform.tfstate"
    region       = local.aws_region
    encrypt      = !local.is_local
    use_lockfile = !local.is_local

    # LocalStack overrides
    endpoints = local.is_local ? {
      s3  = local.localstack_endpoint
      iam = local.localstack_endpoint
      sts = local.localstack_endpoint
    } : {}

    skip_bucket_versioning      = local.is_local
    skip_bucket_ssencryption    = local.is_local
    skip_bucket_root_access     = local.is_local
    skip_bucket_enforced_tls    = local.is_local
    skip_metadata_api_check     = local.is_local
    skip_credentials_validation = local.is_local
    skip_requesting_account_id  = local.is_local

    use_path_style = local.is_local
  }

  generate = {
    path      = "backend.tf"
    if_exists = "overwrite_terragrunt"
  }
}

# ----------------------------------------------------------------------------
# Provider Generation
# ----------------------------------------------------------------------------
generate "provider" {
  path      = "provider.tf"
  if_exists = "overwrite_terragrunt"
  contents  = local.is_local ? local.provider_local : local.provider_aws
}

# ----------------------------------------------------------------------------
# OpenTofu version constraint
# ----------------------------------------------------------------------------
generate "versions" {
  path      = "versions.tf"
  if_exists = "overwrite_terragrunt"
  contents  = <<-EOF
    terraform {
      required_version = ">= 1.8.0"

      required_providers {
        aws = {
          source  = "hashicorp/aws"
          version = "~> 5.80"
        }
      }
    }
  EOF
}

# ----------------------------------------------------------------------------
# Common inputs inherited by all modules
# ----------------------------------------------------------------------------
inputs = {
  environment    = local.environment
  aws_region     = local.aws_region
  aws_account_id = local.aws_account_id
  project_name   = "metricguard"
}
