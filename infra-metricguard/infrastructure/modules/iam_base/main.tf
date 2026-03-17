# ============================================================================
# IAM Base Module — MetricGuard v3
# ============================================================================
# Core IAM roles for EKS infrastructure + generic IRSA factory.
# Zero wildcard permissions. Least-privilege throughout.
# ============================================================================

locals {
  name_prefix  = "${var.project_name}-${var.environment}"
  irsa_enabled = var.eks_oidc_provider_arn != "" && var.eks_oidc_provider_url != ""
}

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

# ----------------------------------------------------------------------------
# EKS Cluster Role (control plane)
# ----------------------------------------------------------------------------
resource "aws_iam_role" "eks_cluster" {
  name = "${local.name_prefix}-eks-cluster"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Principal = {
        Service = "eks.amazonaws.com"
      }
      Action = "sts:AssumeRole"
      Condition = {
        StringEquals = {
          "aws:SourceAccount" = data.aws_caller_identity.current.account_id
        }
      }
    }]
  })

  tags = { Name = "${local.name_prefix}-eks-cluster" }
}

resource "aws_iam_role_policy_attachment" "eks_cluster_policy" {
  role       = aws_iam_role.eks_cluster.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/AmazonEKSClusterPolicy"
}

resource "aws_iam_role_policy_attachment" "eks_vpc_controller" {
  role       = aws_iam_role.eks_cluster.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/AmazonEKSVPCResourceController"
}

# ----------------------------------------------------------------------------
# EKS Node Group Role (worker nodes)
# Minimum required managed policies — no wildcards
# ----------------------------------------------------------------------------
resource "aws_iam_role" "eks_node_group" {
  name = "${local.name_prefix}-eks-node"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Principal = {
        Service = "ec2.amazonaws.com"
      }
      Action = "sts:AssumeRole"
      Condition = {
        StringEquals = {
          "aws:SourceAccount" = data.aws_caller_identity.current.account_id
        }
      }
    }]
  })

  tags = { Name = "${local.name_prefix}-eks-node" }
}

locals {
  node_group_policies = [
    "arn:${data.aws_partition.current.partition}:iam::aws:policy/AmazonEKSWorkerNodePolicy",
    "arn:${data.aws_partition.current.partition}:iam::aws:policy/AmazonEKS_CNI_Policy",
    "arn:${data.aws_partition.current.partition}:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly",
  ]
}

resource "aws_iam_role_policy_attachment" "eks_node_group" {
  for_each = toset(local.node_group_policies)

  role       = aws_iam_role.eks_node_group.name
  policy_arn = each.value
}

# Instance profile for self-managed node groups / Karpenter
resource "aws_iam_instance_profile" "eks_node_group" {
  name = "${local.name_prefix}-eks-node"
  role = aws_iam_role.eks_node_group.name

  tags = { Name = "${local.name_prefix}-eks-node" }
}

# ----------------------------------------------------------------------------
# IRSA Role Factory
# Creates IAM roles that can be assumed by specific K8s ServiceAccounts
# via the EKS OIDC provider. Only created when OIDC provider is configured.
# ----------------------------------------------------------------------------
resource "aws_iam_role" "irsa" {
  for_each = local.irsa_enabled ? var.irsa_roles : {}

  name = "${local.name_prefix}-irsa-${each.key}"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Principal = {
        Federated = var.eks_oidc_provider_arn
      }
      Action = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "${var.eks_oidc_provider_url}:aud" = "sts.amazonaws.com"
          "${var.eks_oidc_provider_url}:sub" = "system:serviceaccount:${each.value.namespace}:${each.value.service_account}"
        }
      }
    }]
  })

  tags = {
    Name             = "${local.name_prefix}-irsa-${each.key}"
    ServiceAccount   = each.value.service_account
    Namespace        = each.value.namespace
  }
}

# Attach managed policies to IRSA roles
resource "aws_iam_role_policy_attachment" "irsa" {
  for_each = {
    for pair in flatten([
      for role_key, role in var.irsa_roles : [
        for idx, arn in role.policy_arns : {
          key        = "${role_key}-${idx}"
          role_key   = role_key
          policy_arn = arn
        }
      ]
    ]) : pair.key => pair
    if local.irsa_enabled
  }

  role       = aws_iam_role.irsa[each.value.role_key].name
  policy_arn = each.value.policy_arn
}

# Attach inline policies to IRSA roles (for fine-grained custom policies)
resource "aws_iam_role_policy" "irsa_inline" {
  for_each = {
    for k, v in var.irsa_roles : k => v
    if local.irsa_enabled && v.inline_policy_json != ""
  }

  name   = "${local.name_prefix}-irsa-${each.key}-inline"
  role   = aws_iam_role.irsa[each.key].id
  policy = each.value.inline_policy_json
}
