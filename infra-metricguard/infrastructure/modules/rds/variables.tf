# ============================================================================
# RDS Module — Variables
# ============================================================================

variable "project_name" {
  description = "Project name used for resource naming"
  type        = string
}

variable "environment" {
  description = "Environment name (local, staging, production)"
  type        = string
}

# --- Networking ---
variable "vpc_id" {
  description = "VPC ID for the DB security group"
  type        = string
}

variable "private_subnet_ids" {
  description = "List of private subnet IDs for the DB subnet group"
  type        = list(string)
}

variable "eks_node_security_group_id" {
  description = "Security group ID of the EKS worker nodes (allowed to connect)"
  type        = string
}

variable "eks_cluster_security_group_id" {
  description = "EKS cluster primary security group ID (pods use this SG via VPC CNI)"
  type        = string
}

# --- Engine ---
variable "engine_version" {
  description = "PostgreSQL engine version"
  type        = string
  default     = "16.6"
}

variable "instance_class" {
  description = "RDS instance class (Graviton t4g for cost savings)"
  type        = string
  default     = "db.t4g.micro"
}

# --- Storage ---
variable "allocated_storage" {
  description = "Initial allocated storage in GB"
  type        = number
  default     = 20
}

variable "max_allocated_storage" {
  description = "Maximum storage in GB for autoscaling (0 = disabled)"
  type        = number
  default     = 100
}

# --- Encryption ---
variable "kms_key_arn" {
  description = "ARN of the KMS key for storage encryption"
  type        = string
}

# --- HA ---
variable "multi_az" {
  description = "Enable Multi-AZ deployment (production only)"
  type        = bool
  default     = false
}

# --- Backup ---
variable "backup_retention_period" {
  description = "Number of days to retain automated backups"
  type        = number
  default     = 7
}

variable "backup_window" {
  description = "Preferred backup window (UTC)"
  type        = string
  default     = "03:00-04:00"
}

variable "maintenance_window" {
  description = "Preferred maintenance window (UTC)"
  type        = string
  default     = "sun:04:30-sun:05:30"
}

# --- Database ---
variable "database_name" {
  description = "Name of the default database to create"
  type        = string
  default     = "metricguard"
}

variable "master_username" {
  description = "Master username for the RDS instance"
  type        = string
  default     = "mgadmin"
}

# --- Monitoring ---
variable "performance_insights_enabled" {
  description = "Enable Performance Insights"
  type        = bool
  default     = true
}

variable "deletion_protection" {
  description = "Enable deletion protection"
  type        = bool
  default     = false
}
