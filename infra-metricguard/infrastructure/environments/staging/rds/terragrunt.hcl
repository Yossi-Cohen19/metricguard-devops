# Staging RDS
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
  mock_outputs_allowed_terraform_commands = ["init", "validate", "plan"]
}

dependency "eks" {
  config_path = "../eks"

  mock_outputs = {
    node_security_group_id             = "sg-mock"
    cluster_primary_security_group_id  = "sg-mock-cluster"
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate", "plan"]
}

dependency "kms" {
  config_path = "../kms"

  mock_outputs = {
    key_arns = { "rds" = "arn:aws:kms:us-east-1:000000000000:key/mock" }
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate", "plan"]
}

inputs = {
  vpc_id                     = dependency.vpc.outputs.vpc_id
  private_subnet_ids         = dependency.vpc.outputs.private_subnet_ids
  eks_node_security_group_id    = dependency.eks.outputs.node_security_group_id
  eks_cluster_security_group_id = dependency.eks.outputs.cluster_primary_security_group_id
  kms_key_arn                   = dependency.kms.outputs.key_arns["rds"]

  instance_class      = "db.t4g.micro"
  multi_az            = false
  deletion_protection = false

  # The module default (16.6) has never matched this instance: with
  # auto_minor_version_upgrade = true, AWS moved it to 16.13, so a plan against
  # the default asks RDS to DOWNGRADE the minor version -- which RDS refuses,
  # failing the apply. Pin the live version instead. Re-pin after any accepted
  # minor upgrade:
  #   aws rds describe-db-instances --db-instance-identifier metricguard-staging-pg \
  #     --query 'DBInstances[0].EngineVersion' --output text
  engine_version = "16.13"
}
