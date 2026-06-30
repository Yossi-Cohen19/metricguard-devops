# Staging DNS (Route53 + ACM)
include "root" {
  path = find_in_parent_folders("root.hcl")
}

terraform {
  source = "../../../modules/dns"
}

inputs = {
  domain_name = "metricguard.io"

  # This stack owns the public hosted zone. Primary production aliases point to
  # the production ALB; durable staging aliases use the staging ALB override
  # fields below.
  api_alb_dns_name = "k8s-REDACTED.us-east-1.elb.amazonaws.com"
  api_alb_zone_id  = "ZREDACTEDZONE2"
  additional_api_subdomains = [
    "staging-api",
  ]
  additional_api_alb_dns_name = "k8s-REDACTED.us-east-1.elb.amazonaws.com"
  additional_api_alb_zone_id  = "ZREDACTEDZONE2"

  frontend_alb_dns_name = "k8s-REDACTED.us-east-1.elb.amazonaws.com"
  frontend_alb_zone_id  = "ZREDACTEDZONE2"
  additional_frontend_subdomains = [
    "staging",
  ]
  additional_frontend_alb_dns_name = "k8s-REDACTED.us-east-1.elb.amazonaws.com"
  additional_frontend_alb_zone_id  = "ZREDACTEDZONE2"
}
