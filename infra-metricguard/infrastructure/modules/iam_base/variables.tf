# ============================================================================
# IAM Base Module — Variables
# ============================================================================

variable "project_name" {
  description = "Project name used for resource naming"
  type        = string
}

variable "environment" {
  description = "Environment name (local, staging, production)"
  type        = string
}

variable "eks_oidc_provider_arn" {
  description = "ARN of the EKS OIDC provider for IRSA trust policies. Empty string skips IRSA resources."
  type        = string
  default     = ""
}

variable "eks_oidc_provider_url" {
  description = "URL of the EKS OIDC provider (without https://). Empty string skips IRSA resources."
  type        = string
  default     = ""
}

variable "irsa_roles" {
  description = "Map of IRSA roles to create. Key = role name suffix, value = SA config."
  type = map(object({
    namespace          = string
    service_account    = string
    policy_arns        = optional(list(string), [])
    inline_policy_json = optional(string, "")
  }))
  default = {}
}
