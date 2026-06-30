# Staging DNS (Route53 + ACM)
include "root" {
  path = find_in_parent_folders("root.hcl")
}

terraform {
  source = "../../../modules/dns"
}

inputs = {
  domain_name = "metricguard.io"

  # ALB DNS values from ALB Controller (kubectl get ingress -n metricguard)
  # API ALB: k8s-metricgu-metricgu-f9944a2265
  api_alb_dns_name = "k8s-REDACTED.us-east-1.elb.amazonaws.com"
  api_alb_zone_id  = "ZREDACTEDZONE2"
  additional_api_subdomains = [
    "staging-api",
  ]

  # Frontend ALB: k8s-metricgu-metricgu-aee4fdb090
  frontend_alb_dns_name = "k8s-REDACTED.us-east-1.elb.amazonaws.com"
  frontend_alb_zone_id  = "ZREDACTEDZONE2"
  additional_frontend_subdomains = [
    "staging",
  ]
}
