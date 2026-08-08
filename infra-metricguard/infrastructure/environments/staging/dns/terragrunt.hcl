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
  # STALE WHILE STAGING IS HIBERNATED (2026-08-04): this ALB was deleted in the
  # cost hibernation, so staging-api/staging currently alias a nonexistent LB
  # and do not resolve. The ALB controller mints a NEW hostname when the app
  # Ingress is next deployed -- update both additional_*_alb_dns_name values
  # from `kubectl get ingress -n metricguard` and re-apply this stack as the
  # final step of waking staging. Production aliases above are live and intact.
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
