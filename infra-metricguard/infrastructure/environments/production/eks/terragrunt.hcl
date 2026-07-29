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
  mock_outputs_allowed_terraform_commands = ["init", "validate"]
}

dependency "iam" {
  config_path = "../iam"

  mock_outputs = {
    eks_cluster_role_arn    = "arn:aws:iam::000000000000:role/mock-cluster"
    eks_node_group_role_arn = "arn:aws:iam::000000000000:role/mock-node"
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate"]
}

dependency "kms" {
  config_path = "../kms"

  mock_outputs = {
    key_arns = { "eks-secrets" = "arn:aws:kms:us-east-1:000000000000:key/mock" }
  }
  mock_outputs_allowed_terraform_commands = ["init", "validate"]
}

inputs = {
  vpc_id              = dependency.vpc.outputs.vpc_id
  private_subnet_ids  = dependency.vpc.outputs.private_subnet_ids
  cluster_role_arn    = dependency.iam.outputs.eks_cluster_role_arn
  node_group_role_arn = dependency.iam.outputs.eks_node_group_role_arn
  secrets_kms_key_arn = dependency.kms.outputs.key_arns["eks-secrets"]

  # Production: right-sized launch baseline. Keep the baseline On-Demand; add
  # Spot later only as burst capacity after canary/stabilization.
  #
  # t4g.large ONLY — do not re-add a smaller type here. EKS derives the
  # kubelet --max-pods for the whole node group from the SMALLEST instance
  # type in this list and applies it to every node, regardless of what each
  # node actually is. With m7g.medium present (2 ENIs x 4 IPs => (2*3)+2 = 8)
  # every t4g.large node was capped at 8 pods instead of the 35 it supports
  # ((3*11)+2), so production sat at 16/16 pods with zero headroom: nothing new
  # could schedule, Helm pre-upgrade hook Jobs could not run, and the log
  # forwarding DaemonSet required by P12-MON-013 could not be placed at all.
  # Verified empirically 2026-07-22 on both clusters (prod observed maxPods=8
  # from m7g.medium; staging observed 17 from t4g.medium).
  node_instance_types = ["t4g.large"]
  node_capacity_type  = "ON_DEMAND"
  node_desired_size   = 2
  node_min_size       = 2
  node_max_size       = 4
  # Changing instance_types replaces the node group, and the module sets
  # create_before_destroy, so the name must change too or the create collides
  # with the live group. Previous suffix: "baseline" (module default).
  node_group_name_suffix = "baseline-v2"
  # Endpoint exposure: A37-001 (Sprint F) set PRIVATE-ONLY as the target state,
  # explicitly allowing public access with an narrow, non-0.0.0.0/0 CIDR list as
  # the sanctioned fallback "if office/VPN/CI-runner CIDR access is ever
  # required". That fallback is the operating reality and is now codified here
  # rather than left as silent drift.
  #
  # Why it is required today: production has NO in-VPC admin path. There is no
  # VPN and no bastion, and — unlike staging — no ArgoCD either, so production
  # is operated by direct `helm`/`kubectl` from the operator workstation. During
  # the 2026-07-14 outage that was the ONLY way to reach the cluster at all.
  # Applying `cluster_endpoint_public_access = false` without first building a
  # private path would lock every operator out of production mid-incident.
  #
  # Reverting to private-only remains the goal and requires, in order:
  #   1. a VPN or in-VPC bastion for admin kubectl,
  #   2. ArgoCD bootstrapped in production so deploys stop needing operator reach,
  #   3. then flip this to false and drop the CIDR list.
  # Until all three exist, this stays true with an explicit /32 allowlist.
  #
  # 0.0.0.0/0 is NEVER acceptable here; scripts/validate_production_infra.sh
  # still fails closed on an open CIDR.
  cluster_endpoint_public_access = true
  # Operator workstation /32s only (dynamic ISP address — expect churn).
  cluster_endpoint_public_access_cidrs = [
    "198.51.100.16/32",
    "198.51.100.17/32",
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
  ]

  access_entries = {
    "localadmin" = {
      principal_arn = "arn:aws:iam::123456789012:user/localadmin"
      policy_arn    = "arn:aws:eks::aws:cluster-access-policy/AmazonEKSClusterAdminPolicy"
      access_scope  = "cluster"
    }
  }
}
