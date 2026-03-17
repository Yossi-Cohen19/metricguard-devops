# ============================================================================
# KMS Module — MetricGuard v3
# ============================================================================
# Customer Managed Keys for data-at-rest encryption (SOC2/GDPR).
# Key policy: root account admin + explicit grants to consuming roles.
# ============================================================================

locals {
  name_prefix = "${var.project_name}-${var.environment}"
}

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

# ----------------------------------------------------------------------------
# KMS Keys — one per entry in var.keys
# ----------------------------------------------------------------------------
resource "aws_kms_key" "this" {
  for_each = var.keys

  description             = each.value.description
  enable_key_rotation     = each.value.enable_key_rotation
  deletion_window_in_days = var.deletion_window_in_days
  multi_region            = false

  policy = data.aws_iam_policy_document.key_policy[each.key].json

  tags = {
    Name        = "${local.name_prefix}-${each.key}"
    Environment = var.environment
    Purpose     = each.key
  }
}

# ----------------------------------------------------------------------------
# Key Aliases — human-readable references
# ----------------------------------------------------------------------------
resource "aws_kms_alias" "this" {
  for_each = var.keys

  name          = "alias/${local.name_prefix}-${each.key}"
  target_key_id = aws_kms_key.this[each.key].key_id
}

# ----------------------------------------------------------------------------
# Key Policy — per key
# - Root account: full admin (required for key manageability)
# - Additional admin ARNs: key administration
# - Additional usage ARNs: encrypt/decrypt grants for consuming services
# ----------------------------------------------------------------------------
data "aws_iam_policy_document" "key_policy" {
  for_each = var.keys

  # Statement 1: Root account admin — required so the key is always manageable
  statement {
    sid    = "RootAccountAdmin"
    effect = "Allow"

    principals {
      type        = "AWS"
      identifiers = ["arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}:root"]
    }

    actions   = ["kms:*"]
    resources = ["*"]
  }

  # Statement 2: Additional admin principals (e.g. CI/CD roles, platform team)
  dynamic "statement" {
    for_each = length(each.value.additional_admin_arns) > 0 ? [1] : []

    content {
      sid    = "KeyAdministrators"
      effect = "Allow"

      principals {
        type        = "AWS"
        identifiers = each.value.additional_admin_arns
      }

      actions = [
        "kms:Create*",
        "kms:Describe*",
        "kms:Enable*",
        "kms:List*",
        "kms:Put*",
        "kms:Update*",
        "kms:Revoke*",
        "kms:Disable*",
        "kms:Get*",
        "kms:Delete*",
        "kms:TagResource",
        "kms:UntagResource",
        "kms:ScheduleKeyDeletion",
        "kms:CancelKeyDeletion",
      ]
      resources = ["*"]
    }
  }

  # Statement 3: Usage principals (encrypt/decrypt for consuming services)
  dynamic "statement" {
    for_each = length(each.value.additional_usage_arns) > 0 ? [1] : []

    content {
      sid    = "KeyUsage"
      effect = "Allow"

      principals {
        type        = "AWS"
        identifiers = each.value.additional_usage_arns
      }

      actions = [
        "kms:Encrypt",
        "kms:Decrypt",
        "kms:ReEncrypt*",
        "kms:GenerateDataKey*",
        "kms:DescribeKey",
      ]
      resources = ["*"]
    }
  }

  # Statement 4: Allow grants for AWS services (RDS, EKS, S3 use grants internally)
  dynamic "statement" {
    for_each = length(each.value.additional_usage_arns) > 0 ? [1] : []

    content {
      sid    = "AllowGrants"
      effect = "Allow"

      principals {
        type        = "AWS"
        identifiers = each.value.additional_usage_arns
      }

      actions = [
        "kms:CreateGrant",
        "kms:ListGrants",
        "kms:RevokeGrant",
      ]
      resources = ["*"]

      condition {
        test     = "Bool"
        variable = "kms:GrantIsForAWSResource"
        values   = ["true"]
      }
    }
  }
}
