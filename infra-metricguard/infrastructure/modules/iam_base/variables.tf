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

# ----------------------------------------------------------------------------
# GitHub Actions OIDC (CI/CD)
# ----------------------------------------------------------------------------
variable "github_oidc_enabled" {
  description = "Whether to create the GitHub Actions OIDC provider and CI role"
  type        = bool
  default     = false
}

variable "github_oidc_provider_arn" {
  description = "Existing GitHub Actions OIDC provider ARN. When set, reuse it instead of creating an account-wide provider."
  type        = string
  default     = ""
}

variable "github_repo" {
  description = "GitHub repository in 'owner/repo' format for OIDC trust policy"
  type        = string
  default     = ""
}

variable "github_ci_ecr_arns" {
  description = "List of ECR repository ARNs the CI role can push to"
  type        = list(string)
  default     = []
}
