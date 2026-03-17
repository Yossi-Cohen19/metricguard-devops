# Local IAM — EKS roles (IRSA skipped until OIDC provider exists)
include "root" {
  path = find_in_parent_folders()
}

terraform {
  source = "../../../modules/iam_base"
}

inputs = {
  # IRSA is configured in Sprint 3 after EKS provides the OIDC provider
  eks_oidc_provider_arn = ""
  eks_oidc_provider_url = ""
  irsa_roles            = {}
}
