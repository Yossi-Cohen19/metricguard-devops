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

  # Staging carries the same ALB alarm set as production so an availability
  # regression is caught here first, and so the alarm behaviour itself can be
  # exercised against staging rather than by breaking production.
  #
  # STALE WHILE STAGING IS HIBERNATED (2026-08-04): this stack is DESTROYED and
  # the ALB name + target-group ARNs below refer to load balancer resources
  # deleted in the cost hibernation. Before re-applying at wake, refresh
  # alb_name and alb_target_groups from the newly minted ALB (the controller
  # names both afresh on every Ingress recreation).
  enable_alb_alarms = true
  alb_name          = "k8s-metricguardstagin-ed46c48318"
  alb_arn_suffix    = ""

  # See the production monitoring terragrunt for why these are hand-captured:
  # the AWS Load Balancer Controller owns these target groups, not Terraform.
  alb_target_groups = {
    api      = "targetgroup/k8s-metricgu-metricgu-4ebd6888a6/a5f2c2aa8f89dbe7"
    frontend = "targetgroup/k8s-metricgu-metricgu-86c7876d23/c916344ab61cc5a3"
  }
}
