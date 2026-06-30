# ============================================================================
# EKS Module — MetricGuard v3
# ============================================================================
# Modern EKS cluster: K8s 1.31+, OIDC/IRSA, envelope encryption,
# Graviton managed node group, standard add-ons. Karpenter-ready.
# ============================================================================

locals {
  name_prefix        = "${var.project_name}-${var.environment}"
  cluster_name       = "${local.name_prefix}-eks"
  node_group_name    = "${local.cluster_name}-${var.node_group_name_suffix}"
  node_instance_name = "${local.node_group_name}-node"
}

data "aws_region" "current" {}
data "aws_caller_identity" "current" {}

# ----------------------------------------------------------------------------
# EKS Cluster
# ----------------------------------------------------------------------------
resource "aws_eks_cluster" "this" {
  name     = local.cluster_name
  version  = var.cluster_version
  role_arn = var.cluster_role_arn

  vpc_config {
    subnet_ids              = var.private_subnet_ids
    endpoint_public_access  = var.cluster_endpoint_public_access
    endpoint_private_access = var.cluster_endpoint_private_access
    public_access_cidrs     = var.cluster_endpoint_public_access_cidrs
    security_group_ids      = [aws_security_group.cluster.id]
  }

  encryption_config {
    provider {
      key_arn = var.secrets_kms_key_arn
    }
    resources = ["secrets"]
  }

  access_config {
    authentication_mode = "API_AND_CONFIG_MAP"
  }

  tags = {
    Name        = local.cluster_name
    Environment = var.environment
  }

  depends_on = [aws_security_group.cluster]
}

# ----------------------------------------------------------------------------
# Cluster Security Group (additional — EKS also creates a managed one)
# ----------------------------------------------------------------------------
resource "aws_security_group" "cluster" {
  name_prefix = "${local.cluster_name}-cluster-"
  description = "EKS cluster additional security group"
  vpc_id      = var.vpc_id

  tags = { Name = "${local.cluster_name}-cluster-sg" }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_vpc_security_group_egress_rule" "cluster_all" {
  security_group_id = aws_security_group.cluster.id
  description       = "Allow all egress"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

# ----------------------------------------------------------------------------
# Node Security Group
# ----------------------------------------------------------------------------
resource "aws_security_group" "node" {
  name_prefix = "${local.cluster_name}-node-"
  description = "EKS worker node security group"
  vpc_id      = var.vpc_id

  tags = merge(
    { Name = "${local.cluster_name}-node-sg" },
    { "kubernetes.io/cluster/${local.cluster_name}" = "owned" },
  )

  lifecycle {
    create_before_destroy = true
  }
}

# Node → Node (all traffic within the group)
resource "aws_vpc_security_group_ingress_rule" "node_self" {
  security_group_id            = aws_security_group.node.id
  description                  = "Node to node"
  ip_protocol                  = "-1"
  referenced_security_group_id = aws_security_group.node.id
}

# Cluster → Node (control plane to nodes)
resource "aws_vpc_security_group_ingress_rule" "node_from_cluster" {
  security_group_id            = aws_security_group.node.id
  description                  = "Control plane to nodes"
  ip_protocol                  = "tcp"
  from_port                    = 1025
  to_port                      = 65535
  referenced_security_group_id = aws_security_group.cluster.id
}

# Cluster → Node (kubelet/webhook on 443)
resource "aws_vpc_security_group_ingress_rule" "node_from_cluster_443" {
  security_group_id            = aws_security_group.node.id
  description                  = "Control plane to node webhooks/kubelet"
  ip_protocol                  = "tcp"
  from_port                    = 443
  to_port                      = 443
  referenced_security_group_id = aws_security_group.cluster.id
}

# Node → Cluster (return traffic from nodes to control plane)
resource "aws_vpc_security_group_ingress_rule" "cluster_from_node" {
  security_group_id            = aws_security_group.cluster.id
  description                  = "Nodes to control plane"
  ip_protocol                  = "tcp"
  from_port                    = 443
  to_port                      = 443
  referenced_security_group_id = aws_security_group.node.id
}

# Node egress (all)
resource "aws_vpc_security_group_egress_rule" "node_all" {
  security_group_id = aws_security_group.node.id
  description       = "Allow all egress"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

# ----------------------------------------------------------------------------
# OIDC Provider for IRSA
# ----------------------------------------------------------------------------
data "tls_certificate" "eks" {
  url = aws_eks_cluster.this.identity[0].oidc[0].issuer
}

resource "aws_iam_openid_connect_provider" "eks" {
  url = aws_eks_cluster.this.identity[0].oidc[0].issuer

  client_id_list  = ["sts.amazonaws.com"]
  thumbprint_list = [data.tls_certificate.eks.certificates[0].sha1_fingerprint]

  tags = { Name = "${local.cluster_name}-oidc" }
}

# ----------------------------------------------------------------------------
# Managed Node Group (Graviton baseline — Karpenter takes over scaling later)
# ----------------------------------------------------------------------------
moved {
  from = aws_launch_template.baseline
  to   = aws_launch_template.baseline[0]
}

resource "aws_launch_template" "baseline" {
  count = var.node_launch_template_enabled ? 1 : 0

  name_prefix = "${local.node_group_name}-"

  block_device_mappings {
    device_name = "/dev/xvda"

    ebs {
      delete_on_termination = true
      volume_size           = var.node_disk_size
      volume_type           = "gp3"
    }
  }

  tag_specifications {
    resource_type = "instance"

    tags = {
      Name        = local.node_instance_name
      Environment = var.environment
      NodeType    = "graviton-baseline"
    }
  }

  tag_specifications {
    resource_type = "volume"

    tags = {
      Name        = "${local.node_instance_name}-vol"
      Environment = var.environment
    }
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_eks_node_group" "baseline" {
  cluster_name    = aws_eks_cluster.this.name
  node_group_name = local.node_group_name
  node_role_arn   = var.node_group_role_arn
  subnet_ids      = var.private_subnet_ids

  instance_types = var.node_instance_types
  capacity_type  = var.node_capacity_type
  disk_size      = var.node_launch_template_enabled ? null : var.node_disk_size
  ami_type       = "AL2023_ARM_64_STANDARD"

  dynamic "launch_template" {
    for_each = var.node_launch_template_enabled ? [1] : []

    content {
      id      = aws_launch_template.baseline[0].id
      version = aws_launch_template.baseline[0].latest_version
    }
  }

  scaling_config {
    desired_size = var.node_desired_size
    min_size     = var.node_min_size
    max_size     = var.node_max_size
  }

  update_config {
    max_unavailable = 1
  }

  tags = {
    Name        = local.node_group_name
    Environment = var.environment
    NodeType    = "graviton-baseline"
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_autoscaling_group_tag" "node_name" {
  count = var.node_launch_template_enabled ? 0 : 1

  autoscaling_group_name = aws_eks_node_group.baseline.resources[0].autoscaling_groups[0].name

  tag {
    key                 = "Name"
    value               = local.node_instance_name
    propagate_at_launch = true
  }
}

# ----------------------------------------------------------------------------
# EKS Add-ons (latest versions, auto-resolved)
# ----------------------------------------------------------------------------
resource "aws_eks_addon" "vpc_cni" {
  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = "vpc-cni"
  resolve_conflicts_on_create = "OVERWRITE"
  resolve_conflicts_on_update = "OVERWRITE"

  tags = { Name = "${local.cluster_name}-vpc-cni" }

  depends_on = [aws_eks_node_group.baseline]
}

resource "aws_eks_addon" "kube_proxy" {
  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = "kube-proxy"
  resolve_conflicts_on_create = "OVERWRITE"
  resolve_conflicts_on_update = "OVERWRITE"

  tags = { Name = "${local.cluster_name}-kube-proxy" }

  depends_on = [aws_eks_node_group.baseline]
}

resource "aws_eks_addon" "coredns" {
  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = "coredns"
  resolve_conflicts_on_create = "OVERWRITE"
  resolve_conflicts_on_update = "OVERWRITE"

  tags = { Name = "${local.cluster_name}-coredns" }

  depends_on = [aws_eks_node_group.baseline]
}

# ----------------------------------------------------------------------------
# EKS Access Entries (API-based auth for IAM principals)
# ----------------------------------------------------------------------------
resource "aws_eks_access_entry" "this" {
  for_each = var.access_entries

  cluster_name  = aws_eks_cluster.this.name
  principal_arn = each.value.principal_arn
}

resource "aws_eks_access_policy_association" "this" {
  for_each = var.access_entries

  cluster_name  = aws_eks_cluster.this.name
  principal_arn = each.value.principal_arn
  policy_arn    = each.value.policy_arn

  access_scope {
    type = each.value.access_scope
  }

  depends_on = [aws_eks_access_entry.this]
}
