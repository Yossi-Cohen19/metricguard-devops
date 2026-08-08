# Staging EKS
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

  # Staging is intentionally cost-optimized: stateless app workloads can tolerate
  # Spot replacement, and the separate node group name lets OpenTofu create the
  # Spot group before removing the old On-Demand baseline group.
  node_group_name_suffix       = "baseline-spot"
  node_instance_types          = ["t4g.medium", "t4g.large", "m6g.large", "m7g.large"]
  node_capacity_type           = "SPOT"
  node_desired_size            = 2
  node_min_size                = 1
  node_max_size                = 4
  node_launch_template_enabled = true

  # Staging stays publicly reachable for admin kubectl during launch, but not
  # from the whole internet. Update these CIDRs when the admin/VPN egress
  # changes — the operator address is a dynamic ISP IP, so this list drifts.
  cluster_endpoint_public_access_cidrs = [
    "198.51.100.16/32",
    "198.51.100.15/32",
    # TEMPORARY (added 2026-07-25, Yossi-approved for the D-33 production API
    # deploy lane): operator-session egress /32. REMOVE AFTER LAUNCH — this
    # entry exists only so the D-33 executor session can reach the control
    # plane; it is revertible by deleting this line and re-applying.
    "198.51.100.13/32",
    # TEMPORARY (added 2026-07-29, Yossi-approved for the EKS 1.31->1.35
    # extended-support upgrade lane): same operator, ISP address churned off
    # 198.51.100.13. REMOVE AFTER LAUNCH together with the entry above.
    "198.51.100.12/32",
    # TEMPORARY (added 2026-08-04, staging rebuild after the cost-hibernation
    # teardown): same operator, ISP address churned again off 198.51.100.12.
    # REMOVE AFTER LAUNCH together with the entries above.
    "198.51.100.11/32",
  ]

  access_entries = {
    "localadmin" = {
      principal_arn = "arn:aws:iam::123456789012:user/localadmin"
      policy_arn    = "arn:aws:eks::aws:cluster-access-policy/AmazonEKSClusterAdminPolicy"
      access_scope  = "cluster"
    }
  }
}
