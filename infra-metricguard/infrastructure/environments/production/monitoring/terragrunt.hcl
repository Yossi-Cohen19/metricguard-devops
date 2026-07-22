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
    db_address = "metricguard-production-pg.mock.local"
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate"]
}

inputs = {
  # CloudWatch's DBInstanceIdentifier dimension needs `metricguard-production-pg`.
  # The RDS module's historical db_instance_id output resolves to the AWS DB
  # resource ID in live state, so derive the identifier from the RDS endpoint.
  db_instance_id = split(".", dependency.rds.outputs.db_address)[0]

  alarm_email = "contact@metricguard.io"

  # Synthetic uptime for the public endpoints. Upload/billing HTTP failures are
  # covered at the edge by the ALB 5xx alarm.
  synthetic_endpoints = {
    api = {
      fqdn          = "api.metricguard.io"
      resource_path = "/healthz"
    }
    frontend = {
      fqdn          = "metricguard.io"
      resource_path = "/api/health"
    }
    dashboard = {
      fqdn          = "dashboard.metricguard.io"
      resource_path = "/api/health"
    }
  }

  enable_alb_alarms = true

  # Target-group ARN suffixes for the healthy-host-floor alarms. These target
  # groups are created by the AWS Load Balancer Controller, not Terraform, so
  # the suffixes are captured here rather than derived. Re-check them if the
  # Ingress is ever recreated (`aws elbv2 describe-target-groups
  # --load-balancer-arn <alb>`); a stale suffix makes the alarm report missing
  # data, which is configured to alarm rather than pass silently.
  alb_target_groups = {
    api      = "targetgroup/k8s-metricgu-metricgu-3838a34e21/2afb2857a9775d6a"
    frontend = "targetgroup/k8s-metricgu-metricgu-cfbeb52497/cfc2e8e84d2839bb"
  }
  alb_name          = "k8s-metricguardproduc-64ad58b361"
  alb_arn_suffix    = ""
}
