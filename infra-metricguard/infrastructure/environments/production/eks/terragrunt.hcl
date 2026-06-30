# Production EKS
include "root" {
  path = find_in_parent_folders("root.hcl")
}

terraform {
  source = "../../../modules/eks"
}

dependency "vpc" {
  config_path = "../vpc"

  mock_outputs = {
    vpc_id             = "vpc-mock"
    private_subnet_ids = ["subnet-mock-1", "subnet-mock-2", "subnet-mock-3"]
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate", "plan"]
}

dependency "iam" {
  config_path = "../iam"

  mock_outputs = {
    eks_cluster_role_arn    = "arn:aws:iam::000000000000:role/mock-cluster"
    eks_node_group_role_arn = "arn:aws:iam::000000000000:role/mock-node"
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate", "plan"]
}

dependency "kms" {
  config_path = "../kms"

  mock_outputs = {
    key_arns = { "eks-secrets" = "arn:aws:kms:us-east-1:000000000000:key/mock" }
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate", "plan"]
}

inputs = {
  vpc_id              = dependency.vpc.outputs.vpc_id
  private_subnet_ids  = dependency.vpc.outputs.private_subnet_ids
  cluster_role_arn    = dependency.iam.outputs.eks_cluster_role_arn
  node_group_role_arn = dependency.iam.outputs.eks_node_group_role_arn
  secrets_kms_key_arn = dependency.kms.outputs.key_arns["eks-secrets"]

  # Production: right-sized launch baseline. Keep the baseline On-Demand; add
  # Spot later only as burst capacity after canary/stabilization.
  node_instance_types = ["t4g.large", "m7g.medium"]
  node_capacity_type  = "ON_DEMAND"
  node_desired_size   = 2
  node_min_size       = 2
  node_max_size       = 4
  # Production API endpoint is PRIVATE-ONLY. There is no public endpoint and no
  # 0.0.0.0/0 exposure (Sprint F / audit A37-001). Reach the cluster via:
  #   - Admin kubectl: VPN / bastion inside the VPC (private access stays on).
  #   - GitOps: ArgoCD runs in-cluster, so it needs no external API reach.
  #   - CI: the GitHub Actions OIDC role only pushes to ECR — it has NO EKS access.
  # If office/VPN/CI-runner CIDR access is ever required, set
  # cluster_endpoint_public_access = true and provide an explicit, non-0.0.0.0/0
  # cidrs list. scripts/validate_production_infra.sh fails if either an open CIDR
  # or public access reappears in any production environment.
  cluster_endpoint_public_access = false
  # AWS retains the last public endpoint restriction list even when public
  # endpoint access is disabled, and rejects attempts to clear it as a no-op.
  # This CIDR is inert while endpoint_public_access=false.
  cluster_endpoint_public_access_cidrs = ["198.51.100.16/32"]

  access_entries = {
    "localadmin" = {
      principal_arn = "arn:aws:iam::123456789012:user/localadmin"
      policy_arn    = "arn:aws:eks::aws:cluster-access-policy/AmazonEKSClusterAdminPolicy"
      access_scope  = "cluster"
    }
  }
}
