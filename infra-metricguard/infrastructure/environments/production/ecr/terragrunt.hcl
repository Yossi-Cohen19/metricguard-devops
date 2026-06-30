# Production ECR lifecycle policy state.
#
# ECR repositories are shared by staging and production deploy workflows in the
# same AWS account. Keep the lifecycle policy in production state so exactly one
# Terragrunt stack owns cleanup for the shared registry.
include "root" {
  path = find_in_parent_folders("root.hcl")
}

terraform {
  source = "../../../modules/ecr"
}

inputs = {
  repository_names = [
    "metricguard-api",
    "metricguard-frontend",
  ]

  untagged_expire_after_days = 7
  tagged_keep_count          = 30
  tag_patterns               = ["v*"]
}
