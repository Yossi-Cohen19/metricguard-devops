# Production WAF
include "root" {
  path = find_in_parent_folders("root.hcl")
}

terraform {
  source = "../../../modules/waf"
}

inputs = {
  # ALBs are owned by the AWS Load Balancer Controller. This stack creates the
  # Regional Web ACL; Helm consumes `terragrunt output -raw web_acl_arn` through
  # ingress.wafv2AclArn so the controller owns the association lifecycle.
  rate_limit     = 2000
  enable_logging = true
  # Approved by Yossi 2026-07-04 (Variant B): Clerk handshake query-size
  # exemption + POST/PUT upload/integrations CRS scope-down — prerequisites
  # for the production test wave (uploads would otherwise 403 at the WAF).
  allow_prelaunch_waf_exceptions = true
}
