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

  node_instance_types = ["t4g.medium"]
  node_desired_size   = 2
  node_min_size       = 1
  node_max_size       = 5

  access_entries = {
    "localadmin" = {
      principal_arn = "arn:aws:iam::123456789012:user/localadmin"
      policy_arn    = "arn:aws:eks::aws:cluster-access-policy/AmazonEKSClusterAdminPolicy"
      access_scope  = "cluster"
    }
  }
}
