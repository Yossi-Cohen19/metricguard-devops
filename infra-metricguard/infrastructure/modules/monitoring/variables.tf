# ============================================================================
# Monitoring Module — Variables
# ============================================================================

variable "project_name" {
  description = "Project name used for resource naming"
  type        = string
}

variable "environment" {
  description = "Environment name (local, staging, production)"
  type        = string
}

# --- On-call routing (FAIL-CLOSED) ------------------------------------------
# No default on purpose (Sprint F / audit A38-OPS-NC-001): terraform errors if
# this is unset or still a placeholder, so alarms can never be created with
# nowhere to page. Set it to a real distribution/on-call address in the
# environment's monitoring/terragrunt.hcl before apply.
variable "alarm_email" {
  description = "Email address subscribed to the alarm SNS topic (on-call)."
  type        = string

  validation {
    condition     = can(regex("^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$", var.alarm_email))
    error_message = "alarm_email must be a real email address. The fail-closed placeholder (REPLACE_WITH_ONCALL_EMAIL) must be replaced before apply."
  }
}

# --- RDS ---------------------------------------------------------------------
variable "db_instance_id" {
  description = "RDS instance identifier to alarm on (CPU/storage/connections)."
  type        = string
}

variable "rds_cpu_threshold_percent" {
  description = "RDS CPUUtilization alarm threshold (percent)."
  type        = number
  default     = 85
}

variable "rds_free_storage_threshold_bytes" {
  description = "RDS FreeStorageSpace alarm threshold (bytes). Default ~5 GiB."
  type        = number
  default     = 5368709120
}

variable "rds_connections_threshold" {
  description = "RDS DatabaseConnections alarm threshold (count)."
  type        = number
  default     = 80
}

# --- ALB (edge HTTP health) --------------------------------------------------
# The ALB is created by the AWS Load Balancer Controller from the Ingress, not
# by Terraform, so its ARN suffix is only known after the first deploy. ALB
# alarms are therefore opt-in: fill alb_arn_suffix and flip enable_alb_alarms
# once the controller has provisioned the LB. Until then, synthetic Route53
# health checks below cover external uptime.
variable "enable_alb_alarms" {
  description = "Create ALB 5xx/latency/unhealthy-host alarms (requires alb_arn_suffix)."
  type        = bool
  default     = false
}

variable "alb_arn_suffix" {
  description = "ALB ARN suffix (app/<name>/<id>) for CloudWatch ALB metrics."
  type        = string
  default     = ""
}

variable "alb_name" {
  description = "Optional ALB name to look up when alb_arn_suffix is not supplied."
  type        = string
  default     = ""
}

variable "alb_5xx_threshold" {
  description = "ALB HTTPCode_Target_5XX_Count alarm threshold per period."
  type        = number
  default     = 25
}

variable "alb_p99_latency_seconds" {
  description = "ALB TargetResponseTime p99 alarm threshold (seconds)."
  type        = number
  default     = 2
}

# --- Synthetic uptime (Route53 health checks) -------------------------------
variable "synthetic_endpoints" {
  description = <<-EOT
    Map of public HTTPS endpoints to health-check. Each entry creates a Route53
    health check + a CloudWatch alarm on HealthCheckStatus. Covers API,
    frontend, and (when wired) the SARIF-upload and billing-webhook paths.
  EOT
  type = map(object({
    fqdn          = string
    resource_path = string
  }))
  default = {}
}
