# ============================================================================
# ECR Lifecycle Policy Module — MetricGuard
# ============================================================================
# The repositories already exist and are populated by GitHub Actions. This module
# manages lifecycle policies only, avoiding Terraform ownership/import of the
# repositories themselves.
# ============================================================================

data "aws_ecr_repository" "this" {
  for_each = toset(var.repository_names)

  name = each.key
}

locals {
  lifecycle_policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Expire untagged images after ${var.untagged_expire_after_days} days"
        selection = {
          tagStatus   = "untagged"
          countType   = "sinceImagePushed"
          countUnit   = "days"
          countNumber = var.untagged_expire_after_days
        }
        action = {
          type = "expire"
        }
      },
      {
        rulePriority = 2
        description  = "Keep the latest ${var.tagged_keep_count} release-tagged images"
        selection = {
          tagStatus      = "tagged"
          tagPatternList = var.tag_patterns
          countType      = "imageCountMoreThan"
          countNumber    = var.tagged_keep_count
        }
        action = {
          type = "expire"
        }
      },
    ]
  })
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each = data.aws_ecr_repository.this

  repository = each.value.name
  policy     = local.lifecycle_policy
}
