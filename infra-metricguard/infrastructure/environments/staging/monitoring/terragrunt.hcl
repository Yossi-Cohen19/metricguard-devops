# Staging Monitoring — alerting & synthetic uptime as code (Sprint F)
include "root" {
  path = find_in_parent_folders("root.hcl")
}

terraform {
  source = "../../../modules/monitoring"
}

dependency "rds" {
  config_path = "../rds"

  mock_outputs = {
    db_instance_id = "metricguard-staging-pg-mock"
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate", "plan"]
}

inputs = {
  db_instance_id = dependency.rds.outputs.db_instance_id

  # FAIL-CLOSED placeholder — replace before apply (audit A38-OPS-NC-001).
  alarm_email = "REPLACE_WITH_ONCALL_EMAIL"

  synthetic_endpoints = {
    api = {
      fqdn          = "staging-api.metricguard.io"
      resource_path = "/healthz"
    }
    frontend = {
      fqdn          = "staging.metricguard.io"
      resource_path = "/api/health"
    }
  }

  enable_alb_alarms = false
  alb_arn_suffix    = ""
}
