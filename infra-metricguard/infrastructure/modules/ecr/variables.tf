# ============================================================================
# ECR Lifecycle Policy Module — Variables
# ============================================================================

variable "project_name" {
  description = "Project name used for resource naming."
  type        = string
}

variable "environment" {
  description = "Environment owning the shared registry lifecycle policy state."
  type        = string
}

variable "repository_names" {
  description = "Existing ECR repositories that should receive the lifecycle policy."
  type        = list(string)

  validation {
    condition     = length(var.repository_names) > 0
    error_message = "repository_names must contain at least one existing ECR repository."
  }
}

variable "untagged_expire_after_days" {
  description = "Expire untagged images older than this many days."
  type        = number
  default     = 7

  validation {
    condition     = var.untagged_expire_after_days >= 1
    error_message = "untagged_expire_after_days must be at least 1."
  }
}

variable "tagged_keep_count" {
  description = "Keep this many newest release-tagged images before expiring older matching tagged images."
  type        = number
  default     = 30

  validation {
    condition     = var.tagged_keep_count >= 10
    error_message = "tagged_keep_count must keep at least 10 tagged images."
  }
}

variable "tag_patterns" {
  description = "ECR lifecycle tag patterns treated as release tags."
  type        = list(string)
  default     = ["v*"]

  validation {
    condition     = length(var.tag_patterns) > 0
    error_message = "tag_patterns must contain at least one pattern for tagged-image retention."
  }
}
