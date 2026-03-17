# ============================================================================
# VPC Module — MetricGuard v3
# ============================================================================
# FinOps-optimized: single NAT GW (toggleable), S3 Gateway Endpoint ($0),
# 3-AZ public/private subnets with EKS auto-discovery tags.
# ============================================================================

locals {
  name_prefix = "${var.project_name}-${var.environment}"

  # Determine how many NAT Gateways to create
  nat_count = var.single_nat_gateway ? 1 : var.az_count

  # EKS-specific tags — only applied when cluster_name is provided
  eks_owned_tag = var.cluster_name != "" ? {
    "kubernetes.io/cluster/${var.cluster_name}" = "shared"
  } : {}
}

# ----------------------------------------------------------------------------
# Data: Available AZs in the current region
# ----------------------------------------------------------------------------
data "aws_availability_zones" "available" {
  state = "available"

  filter {
    name   = "opt-in-status"
    values = ["opt-in-not-required"]
  }
}

# ----------------------------------------------------------------------------
# VPC
# ----------------------------------------------------------------------------
resource "aws_vpc" "this" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = merge(
    { Name = "${local.name_prefix}-vpc" },
    local.eks_owned_tag,
  )
}

# ----------------------------------------------------------------------------
# Internet Gateway
# ----------------------------------------------------------------------------
resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id

  tags = { Name = "${local.name_prefix}-igw" }
}

# ----------------------------------------------------------------------------
# Public Subnets (one per AZ)
# CIDR: 10.0.0.0/20, 10.0.16.0/20, 10.0.32.0/20  (/20 = 4094 hosts each)
# ----------------------------------------------------------------------------
resource "aws_subnet" "public" {
  count = var.az_count

  vpc_id                  = aws_vpc.this.id
  cidr_block              = cidrsubnet(var.vpc_cidr, 4, count.index)
  availability_zone       = data.aws_availability_zones.available.names[count.index]
  map_public_ip_on_launch = true

  tags = merge(
    {
      Name                     = "${local.name_prefix}-public-${data.aws_availability_zones.available.names[count.index]}"
      "kubernetes.io/role/elb" = "1"
      Tier                     = "public"
    },
    local.eks_owned_tag,
  )
}

# ----------------------------------------------------------------------------
# Private Subnets (one per AZ)
# CIDR: 10.0.128.0/20, 10.0.144.0/20, 10.0.160.0/20
# Offset by 8 to leave room for future subnet tiers (DB, cache, etc.)
# ----------------------------------------------------------------------------
resource "aws_subnet" "private" {
  count = var.az_count

  vpc_id            = aws_vpc.this.id
  cidr_block        = cidrsubnet(var.vpc_cidr, 4, count.index + 8)
  availability_zone = data.aws_availability_zones.available.names[count.index]

  tags = merge(
    {
      Name                              = "${local.name_prefix}-private-${data.aws_availability_zones.available.names[count.index]}"
      "kubernetes.io/role/internal-elb" = "1"
      Tier                              = "private"
    },
    local.eks_owned_tag,
  )
}

# ----------------------------------------------------------------------------
# Elastic IPs for NAT Gateway(s)
# ----------------------------------------------------------------------------
resource "aws_eip" "nat" {
  count = local.nat_count

  domain = "vpc"

  tags = { Name = "${local.name_prefix}-nat-eip-${count.index}" }
}

# ----------------------------------------------------------------------------
# NAT Gateway(s)
# single_nat_gateway=true  → 1 NAT in the first public subnet  (~$32/mo)
# single_nat_gateway=false → 1 NAT per AZ                      (~$96/mo for 3 AZs)
# ----------------------------------------------------------------------------
resource "aws_nat_gateway" "this" {
  count = local.nat_count

  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.public[count.index].id

  tags = { Name = "${local.name_prefix}-nat-${count.index}" }

  depends_on = [aws_internet_gateway.this]
}

# ----------------------------------------------------------------------------
# Route Tables — Public
# ----------------------------------------------------------------------------
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id

  tags = { Name = "${local.name_prefix}-rt-public" }
}

resource "aws_route" "public_internet" {
  route_table_id         = aws_route_table.public.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.this.id
}

resource "aws_route_table_association" "public" {
  count = var.az_count

  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# ----------------------------------------------------------------------------
# Route Tables — Private (one per AZ for future multi-NAT flexibility)
# ----------------------------------------------------------------------------
resource "aws_route_table" "private" {
  count = var.az_count

  vpc_id = aws_vpc.this.id

  tags = {
    Name = "${local.name_prefix}-rt-private-${data.aws_availability_zones.available.names[count.index]}"
  }
}

resource "aws_route" "private_nat" {
  count = var.az_count

  route_table_id         = aws_route_table.private[count.index].id
  destination_cidr_block = "0.0.0.0/0"
  nat_gateway_id         = aws_nat_gateway.this[var.single_nat_gateway ? 0 : count.index].id
}

resource "aws_route_table_association" "private" {
  count = var.az_count

  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private[count.index].id
}

# ----------------------------------------------------------------------------
# S3 Gateway VPC Endpoint — $0, avoids NAT data processing charges for S3
# Attached to ALL private route tables
# ----------------------------------------------------------------------------
data "aws_region" "current" {}

resource "aws_vpc_endpoint" "s3" {
  vpc_id       = aws_vpc.this.id
  service_name = "com.amazonaws.${data.aws_region.current.name}.s3"

  vpc_endpoint_type = "Gateway"
  route_table_ids   = aws_route_table.private[*].id

  tags = { Name = "${local.name_prefix}-vpce-s3" }
}

# ----------------------------------------------------------------------------
# VPC Flow Logs (optional — SOC2 compliance for production)
# ----------------------------------------------------------------------------
resource "aws_cloudwatch_log_group" "flow_logs" {
  count = var.enable_flow_logs ? 1 : 0

  name              = "/aws/vpc/flow-logs/${local.name_prefix}"
  retention_in_days = var.flow_logs_retention_days

  tags = { Name = "${local.name_prefix}-flow-logs" }
}

resource "aws_iam_role" "flow_logs" {
  count = var.enable_flow_logs ? 1 : 0

  name = "${local.name_prefix}-vpc-flow-logs"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Principal = {
        Service = "vpc-flow-logs.amazonaws.com"
      }
      Action = "sts:AssumeRole"
      Condition = {
        StringEquals = {
          "aws:SourceAccount" = data.aws_caller_identity.current[0].account_id
        }
      }
    }]
  })

  tags = { Name = "${local.name_prefix}-vpc-flow-logs" }
}

data "aws_caller_identity" "current" {
  count = var.enable_flow_logs ? 1 : 0
}

resource "aws_iam_role_policy" "flow_logs" {
  count = var.enable_flow_logs ? 1 : 0

  name = "${local.name_prefix}-vpc-flow-logs"
  role = aws_iam_role.flow_logs[0].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "logs:CreateLogGroup",
        "logs:CreateLogStream",
        "logs:PutLogEvents",
        "logs:DescribeLogGroups",
        "logs:DescribeLogStreams",
      ]
      Resource = "${aws_cloudwatch_log_group.flow_logs[0].arn}:*"
    }]
  })
}

resource "aws_flow_log" "this" {
  count = var.enable_flow_logs ? 1 : 0

  vpc_id               = aws_vpc.this.id
  traffic_type         = "ALL"
  log_destination_type = "cloud-watch-logs"
  log_destination      = aws_cloudwatch_log_group.flow_logs[0].arn
  iam_role_arn         = aws_iam_role.flow_logs[0].arn

  max_aggregation_interval = 60

  tags = { Name = "${local.name_prefix}-flow-log" }
}
