# Local KMS — CMKs for RDS, EKS Secrets, S3
include "root" {
  path = find_in_parent_folders()
}

terraform {
  source = "../../../modules/kms"
}

inputs = {
  keys = {
    rds = {
      description = "CMK for RDS PostgreSQL encryption at rest"
    }
    eks-secrets = {
      description = "CMK for EKS Kubernetes Secrets envelope encryption"
    }
    s3 = {
      description = "CMK for S3 bucket encryption (tfstate, SARIF reports)"
    }
  }
}
