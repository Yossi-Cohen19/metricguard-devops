# ============================================================================
# DNS Module — Variables
# ============================================================================

variable "project_name" {
  description = "Project name used for resource naming"
  type        = string
}

variable "environment" {
  description = "Environment name (staging, production)"
  type        = string
}

variable "domain_name" {
  description = "Root domain name (e.g., metricguard.io)"
  type        = string
}

variable "api_subdomain" {
  description = "Subdomain for the API"
  type        = string
  default     = "api"
}

variable "dashboard_subdomain" {
  description = "Subdomain for the frontend dashboard"
  type        = string
  default     = "dashboard"
}

# --- ALB DNS (optional, empty = skip alias records) ---

variable "api_alb_dns_name" {
  description = "DNS name of the API ALB (from ALB Controller)"
  type        = string
  default     = ""
}

variable "api_alb_zone_id" {
  description = "Hosted zone ID of the API ALB"
  type        = string
  default     = ""
}

variable "frontend_alb_dns_name" {
  description = "DNS name of the Frontend ALB"
  type        = string
  default     = ""
}

variable "frontend_alb_zone_id" {
  description = "Hosted zone ID of the Frontend ALB"
  type        = string
  default     = ""
}
