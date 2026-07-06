# ============================================================================
# WAF Module — Variables
# ============================================================================

variable "project_name" {
  description = "Project name used for resource naming"
  type        = string
}

variable "environment" {
  description = "Environment name (local, staging, production)"
  type        = string
}

variable "alb_arn" {
  description = "Optional ARN of an existing ALB to associate directly. Leave null when the AWS Load Balancer Controller attaches the Web ACL via the alb.ingress.kubernetes.io/wafv2-acl-arn annotation."
  type        = string
  default     = null
}

variable "rate_limit" {
  description = "Maximum requests per 5-minute window per IP"
  type        = number
  default     = 2000
}

variable "ip_allowlist" {
  description = "List of CIDR blocks to always allow (e.g., office IPs)"
  type        = list(string)
  default     = []
}

variable "enable_logging" {
  description = "Enable WAF logging to CloudWatch"
  type        = bool
  default     = true
}

variable "allow_prelaunch_waf_exceptions" {
  description = "When true, scope AWS CRS away from (1) authenticated prelaunch API routes that legitimately store loopback telemetry endpoints or accept larger scanner reports, and (2) GET requests whose entire query string is an inert-charset Clerk __clerk_handshake redirect (the handshake JWT exceeds CRS's 2 KiB query-string cap). Also scopes AWS SQLi away from POST /api/v1/sarif/upload only; rate-limit, query-size-guard, KnownBadInputs, and IP reputation still evaluate that request and every other path keeps SQLi."
  type        = bool
  default     = false
}
