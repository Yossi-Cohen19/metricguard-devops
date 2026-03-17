# Local RDS
include "root" {
  path = find_in_parent_folders()
}

terraform {
  source = "../../../modules/rds"
}

# ---------------------------------------------------------------------------
# Dependencies — pull outputs from VPC, EKS (node SG), KMS
# ---------------------------------------------------------------------------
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
    node_security_group_id = "sg-mock"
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

# ---------------------------------------------------------------------------
# Inputs
# ---------------------------------------------------------------------------
inputs = {
  vpc_id                     = dependency.vpc.outputs.vpc_id
  private_subnet_ids         = dependency.vpc.outputs.private_subnet_ids
  eks_node_security_group_id = dependency.eks.outputs.node_security_group_id
  kms_key_arn                = dependency.kms.outputs.key_arns["rds"]

  # Local: minimal instance, no HA
  instance_class  = "db.t4g.micro"
  multi_az        = false
  deletion_protection = false
}
