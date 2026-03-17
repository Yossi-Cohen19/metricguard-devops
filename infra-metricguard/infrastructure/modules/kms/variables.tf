# ============================================================================
# KMS Module — Variables
# ============================================================================

variable "project_name" {
  description = "Project name used for resource naming"
  type        = string
}

variable "environment" {
  description = "Environment name (local, staging, production)"
  type        = string
}

variable "keys" {
  description = "Map of KMS keys to create. Key = logical name (e.g. rds, eks-secrets, s3)."
  type = map(object({
    description         = string
    enable_key_rotation = optional(bool, true)
    additional_admin_arns = optional(list(string), [])
    additional_usage_arns = optional(list(string), [])
  }))
}

variable "deletion_window_in_days" {
  description = "Waiting period before KMS key deletion (7-30 days)"
  type        = number
  default     = 14

  validation {
    condition     = var.deletion_window_in_days >= 7 && var.deletion_window_in_days <= 30
    error_message = "deletion_window_in_days must be between 7 and 30."
  }
}
