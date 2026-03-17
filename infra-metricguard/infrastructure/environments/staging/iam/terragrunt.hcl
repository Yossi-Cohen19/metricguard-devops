# Staging IAM
include "root" {
  path = find_in_parent_folders("root.hcl")
}

terraform {
  source = "../../../modules/iam_base"
}

inputs = {
  eks_oidc_provider_arn = ""  # Populated after EKS is deployed
  eks_oidc_provider_url = ""
  irsa_roles            = {}
}
