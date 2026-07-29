# Production RDS
include "root" {
  path = find_in_parent_folders("root.hcl")
}

terraform {
  source = "../../../modules/rds"
}

dependency "vpc" {
  config_path = "../vpc"

  mock_outputs = {
    vpc_id             = "vpc-mock"
    private_subnet_ids = ["subnet-mock-1", "subnet-mock-2", "subnet-mock-3"]
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate"]
}

dependency "eks" {
  config_path = "../eks"

  mock_outputs = {
    node_security_group_id            = "sg-mock"
    cluster_primary_security_group_id = "sg-mock-cluster"
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate"]
}

dependency "kms" {
  config_path = "../kms"

  mock_outputs = {
    key_arns = { "rds" = "arn:aws:kms:us-east-1:000000000000:key/mock" }
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate"]
}

inputs = {
  vpc_id                        = dependency.vpc.outputs.vpc_id
  private_subnet_ids            = dependency.vpc.outputs.private_subnet_ids
  eks_node_security_group_id    = dependency.eks.outputs.node_security_group_id
  eks_cluster_security_group_id = dependency.eks.outputs.cluster_primary_security_group_id
  kms_key_arn                   = dependency.kms.outputs.key_arns["rds"]

  # Production: larger instance, protection enabled
  # multi_az disabled pre-launch for cost (~$48/mo); re-enable before taking
  # real customer traffic — single-AZ has no automatic failover.
  engine_version               = "16.13"
  instance_class               = "db.t4g.medium"
  multi_az                     = false
  deletion_protection          = true
  backup_retention_period      = 14
  performance_insights_enabled = true
  allocated_storage            = 50
  max_allocated_storage        = 500
}
