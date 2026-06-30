# ============================================================================
# ECR Lifecycle Policy Module — Outputs
# ============================================================================

output "repositories_with_lifecycle_policy" {
  description = "ECR repositories with a managed lifecycle policy."
  value       = sort(keys(aws_ecr_lifecycle_policy.this))
}

output "untagged_expire_after_days" {
  description = "Configured age limit for untagged images."
  value       = var.untagged_expire_after_days
}

output "tagged_keep_count" {
  description = "Configured release-tag retention count."
  value       = var.tagged_keep_count
}
