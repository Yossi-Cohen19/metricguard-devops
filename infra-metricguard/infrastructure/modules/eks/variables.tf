# ============================================================================
# EKS Module — Variables
# ============================================================================

variable "project_name" {
  description = "Project name used for resource naming"
  type        = string
}

variable "environment" {
  description = "Environment name (local, staging, production)"
  type        = string
}

variable "cluster_version" {
  # Both clusters silently aged out of standard support on this default (1.31
  # went EOL 2025-11-26) and billed EKS extended support at $0.60/hr instead of
  # $0.10/hr — ~$730/mo across the two. Upgraded to 1.35 on 2026-07-29.
  # 1.35 standard support ends 2027-03-27: bump this before then.
  description = "Kubernetes version for the EKS cluster"
  type        = string
  default     = "1.35"
}

# --- Networking ---
variable "vpc_id" {
  description = "VPC ID where the EKS cluster will be deployed"
  type        = string
}

variable "private_subnet_ids" {
  description = "List of private subnet IDs for the EKS cluster and node groups"
  type        = list(string)
}

# --- IAM ---
variable "cluster_role_arn" {
  description = "ARN of the IAM role for the EKS cluster (from iam_base module)"
  type        = string
}

variable "node_group_role_arn" {
  description = "ARN of the IAM role for the EKS node group (from iam_base module)"
  type        = string
}

# --- Encryption ---
variable "secrets_kms_key_arn" {
  description = "ARN of the KMS key for EKS Secrets envelope encryption"
  type        = string
}

# --- Node Group ---
variable "node_group_name_suffix" {
  description = "Suffix for the managed node group name after the cluster name"
  type        = string
  default     = "baseline"
}

variable "node_instance_types" {
  description = "Instance types for the managed node group (Graviton preferred)"
  type        = list(string)
  default     = ["t4g.medium"]
}

variable "node_capacity_type" {
  description = "Capacity type for the managed node group (ON_DEMAND or SPOT)"
  type        = string
  default     = "ON_DEMAND"

  validation {
    condition     = contains(["ON_DEMAND", "SPOT"], var.node_capacity_type)
    error_message = "node_capacity_type must be ON_DEMAND or SPOT."
  }
}

variable "node_desired_size" {
  description = "Desired number of nodes in the managed node group"
  type        = number
  default     = 2
}

variable "node_min_size" {
  description = "Minimum number of nodes in the managed node group"
  type        = number
  default     = 1
}

variable "node_max_size" {
  description = "Maximum number of nodes in the managed node group"
  type        = number
  default     = 5
}

variable "node_disk_size" {
  description = "Disk size in GB for worker nodes"
  type        = number
  default     = 30
}

variable "node_launch_template_enabled" {
  description = "Attach the module-managed launch template to the node group so EC2 instances/volumes receive Name tags at launch"
  type        = bool
  default     = false
}

# --- Access ---
variable "cluster_endpoint_public_access" {
  description = "Enable public access to the EKS API endpoint"
  type        = bool
  default     = true
}

variable "cluster_endpoint_private_access" {
  description = "Enable private access to the EKS API endpoint"
  type        = bool
  default     = true
}

variable "cluster_endpoint_public_access_cidrs" {
  description = "CIDR blocks allowed to access the public EKS API endpoint"
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

# --- Access Entries ---
variable "access_entries" {
  description = "Map of IAM principals to grant EKS API access"
  type = map(object({
    principal_arn = string
    policy_arn    = string
    access_scope  = string
  }))
  default = {}
}
