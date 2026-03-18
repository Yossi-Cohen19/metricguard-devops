# ============================================================================
# RDS Module — MetricGuard v3
# ============================================================================
# PostgreSQL 16+, Graviton instances, KMS encryption, Secrets Manager
# managed credentials, EKS-only network access. Multi-tenant ready.
# ============================================================================

locals {
  name_prefix = "${var.project_name}-${var.environment}"
  db_name     = "${local.name_prefix}-pg"
}

# ----------------------------------------------------------------------------
# DB Subnet Group (private subnets only)
# ----------------------------------------------------------------------------
resource "aws_db_subnet_group" "this" {
  name       = "${local.db_name}-subnet-group"
  subnet_ids = var.private_subnet_ids

  tags = { Name = "${local.db_name}-subnet-group" }
}

# ----------------------------------------------------------------------------
# Security Group — allows access ONLY from EKS nodes
# ----------------------------------------------------------------------------
resource "aws_security_group" "this" {
  name_prefix = "${local.db_name}-"
  description = "RDS PostgreSQL - access from EKS nodes only"
  vpc_id      = var.vpc_id

  tags = { Name = "${local.db_name}-sg" }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_vpc_security_group_ingress_rule" "from_eks" {
  security_group_id            = aws_security_group.this.id
  description                  = "PostgreSQL from EKS nodes"
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  referenced_security_group_id = var.eks_node_security_group_id
}

resource "aws_vpc_security_group_ingress_rule" "from_eks_cluster" {
  security_group_id            = aws_security_group.this.id
  description                  = "PostgreSQL from EKS pods (cluster primary SG)"
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  referenced_security_group_id = var.eks_cluster_security_group_id
}

# No egress rules — RDS initiated connections not needed

# ----------------------------------------------------------------------------
# RDS Parameter Group (PostgreSQL 16 tuning baseline)
# ----------------------------------------------------------------------------
resource "aws_db_parameter_group" "this" {
  name_prefix = "${local.db_name}-"
  family      = "postgres16"
  description = "MetricGuard PostgreSQL 16 parameters"

  # Force SSL connections (dynamic parameter, but AWS returns pending-reboot in state)
  parameter {
    name         = "rds.force_ssl"
    value        = "1"
    apply_method = "pending-reboot"
  }

  # Log slow queries (> 1s)
  parameter {
    name  = "log_min_duration_statement"
    value = "1000"
  }

  # Enable pg_stat_statements for query performance analysis
  parameter {
    name         = "shared_preload_libraries"
    value        = "pg_stat_statements"
    apply_method = "pending-reboot"
  }

  parameter {
    name  = "pg_stat_statements.track"
    value = "all"
  }

  tags = { Name = "${local.db_name}-params" }

  lifecycle {
    create_before_destroy = true
  }
}

# ----------------------------------------------------------------------------
# RDS Instance
# - Master credentials managed by AWS Secrets Manager (no plaintext passwords)
# - KMS encryption at rest
# - Performance Insights with KMS encryption
# ----------------------------------------------------------------------------
resource "aws_db_instance" "this" {
  identifier = local.db_name

  # Engine
  engine         = "postgres"
  engine_version = var.engine_version
  instance_class = var.instance_class

  # Storage
  allocated_storage     = var.allocated_storage
  max_allocated_storage = var.max_allocated_storage
  storage_type          = "gp3"
  storage_encrypted     = true
  kms_key_id            = var.kms_key_arn

  # Database
  db_name  = var.database_name
  username = var.master_username
  port     = 5432

  # Secrets Manager managed credentials (no master_password needed)
  manage_master_user_password   = true
  master_user_secret_kms_key_id = var.kms_key_arn

  # Networking
  db_subnet_group_name   = aws_db_subnet_group.this.name
  vpc_security_group_ids = [aws_security_group.this.id]
  publicly_accessible    = false
  multi_az               = var.multi_az

  # Parameters
  parameter_group_name = aws_db_parameter_group.this.name

  # Backup
  backup_retention_period = var.backup_retention_period
  backup_window           = var.backup_window
  maintenance_window      = var.maintenance_window
  copy_tags_to_snapshot   = true
  skip_final_snapshot     = var.environment != "production"
  final_snapshot_identifier = var.environment == "production" ? "${local.db_name}-final" : null

  # Monitoring
  performance_insights_enabled    = var.performance_insights_enabled
  performance_insights_kms_key_id = var.performance_insights_enabled ? var.kms_key_arn : null

  # Protection
  deletion_protection = var.deletion_protection

  # Upgrades
  auto_minor_version_upgrade  = true
  allow_major_version_upgrade = false

  tags = {
    Name        = local.db_name
    Environment = var.environment
  }

  # master_user_secret is provider-managed; no ignore_changes needed
}
