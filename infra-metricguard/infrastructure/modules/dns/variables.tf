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

variable "additional_api_subdomains" {
  description = "Additional API subdomains that should alias to the API ALB"
  type        = list(string)
  default     = []
}

variable "additional_frontend_subdomains" {
  description = "Additional frontend subdomains that should alias to the frontend ALB"
  type        = list(string)
  default     = []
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

variable "additional_api_alb_dns_name" {
  description = "Optional ALB DNS name for additional API aliases. Defaults to api_alb_dns_name."
  type        = string
  default     = ""
}

variable "additional_api_alb_zone_id" {
  description = "Optional ALB hosted zone ID for additional API aliases. Defaults to api_alb_zone_id."
  type        = string
  default     = ""
}

variable "additional_frontend_alb_dns_name" {
  description = "Optional ALB DNS name for additional frontend aliases. Defaults to frontend_alb_dns_name."
  type        = string
  default     = ""
}

variable "additional_frontend_alb_zone_id" {
  description = "Optional ALB hosted zone ID for additional frontend aliases. Defaults to frontend_alb_zone_id."
  type        = string
  default     = ""
}
