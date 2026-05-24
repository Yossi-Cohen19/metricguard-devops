# Production Monitoring — alerting & synthetic uptime as code (Sprint F)
include "root" {
  path = find_in_parent_folders("root.hcl")
}

terraform {
  source = "../../../modules/monitoring"
}

dependency "rds" {
  config_path = "../rds"

  mock_outputs = {
    db_instance_id = "metricguard-production-pg-mock"
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate", "plan"]
}

inputs = {
  db_instance_id = dependency.rds.outputs.db_instance_id

  # FAIL-CLOSED: this placeholder fails var.alarm_email validation, so
  # `terragrunt apply` errors until a real on-call address is set. Replace it
  # before applying (audit A38-OPS-NC-001).
  alarm_email = "REPLACE_WITH_ONCALL_EMAIL"

  # Synthetic uptime for the public endpoints. Upload/billing HTTP failures are
  # covered at the edge by the ALB 5xx alarm once enable_alb_alarms is set after
  # the ALB controller provisions the load balancer (fill alb_arn_suffix then).
  synthetic_endpoints = {
    api = {
      fqdn          = "api.metricguard.io"
      resource_path = "/healthz"
    }
    frontend = {
      fqdn          = "dashboard.metricguard.io"
      resource_path = "/api/health"
    }
  }

  enable_alb_alarms = false # flip true + set alb_arn_suffix after first deploy
  alb_arn_suffix    = ""
}
