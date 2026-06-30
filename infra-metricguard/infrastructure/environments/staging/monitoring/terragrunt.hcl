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
    db_address = "metricguard-staging-pg.mock.local"
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate", "plan"]
}

inputs = {
  # CloudWatch's DBInstanceIdentifier dimension needs `metricguard-staging-pg`.
  # The RDS module's historical db_instance_id output resolves to the AWS DB
  # resource ID in live state, so derive the identifier from the RDS endpoint.
  db_instance_id = split(".", dependency.rds.outputs.db_address)[0]

  alarm_email = "contact@metricguard.io"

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
  alb_name          = ""
  alb_arn_suffix    = ""
}
