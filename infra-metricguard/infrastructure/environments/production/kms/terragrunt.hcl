# Production KMS
include "root" {
  path = find_in_parent_folders("root.hcl")
}

terraform {
  source = "../../../modules/kms"
}

inputs = {
  keys = {
    rds = {
      description         = "CMK for RDS PostgreSQL encryption at rest"
      enable_key_rotation = true
    }
    eks-secrets = {
      description         = "CMK for EKS Kubernetes Secrets envelope encryption"
      enable_key_rotation = true
    }
    s3 = {
      description         = "CMK for S3 bucket encryption (tfstate, SARIF reports)"
      enable_key_rotation = true
    }
  }

  deletion_window_in_days = 30
}
