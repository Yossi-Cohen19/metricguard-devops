# ============================================================================
# Monitoring Module — MetricGuard
# ============================================================================
# Alerting-as-code (Sprint F / audit A38-OPS-NC-001):
#   - SNS topic + email subscription (fail-closed via var.alarm_email)
#   - RDS CPU / free-storage / connections alarms
#   - Optional ALB 5xx / latency / unhealthy-host alarms (opt-in)
#   - Synthetic Route53 health checks + CloudWatch alarms for public endpoints
# All alarms route to the single on-call SNS topic.
# ============================================================================

locals {
  name_prefix             = "${var.project_name}-${var.environment}"
  resolved_alb_arn_suffix = var.alb_arn_suffix != "" ? var.alb_arn_suffix : try(split("loadbalancer/", data.aws_lb.alb[0].arn)[1], "")
}

data "aws_lb" "alb" {
  count = var.enable_alb_alarms && var.alb_arn_suffix == "" && var.alb_name != "" ? 1 : 0

  name = var.alb_name
}

# ----------------------------------------------------------------------------
# SNS topic — single on-call destination
# ----------------------------------------------------------------------------
resource "aws_sns_topic" "alerts" {
  name = "${local.name_prefix}-alerts"
  tags = { Name = "${local.name_prefix}-alerts" }
}

resource "aws_sns_topic_subscription" "alerts_email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

# ----------------------------------------------------------------------------
# RDS alarms (instance is Terraform-managed → identifier is known)
# ----------------------------------------------------------------------------
resource "aws_cloudwatch_metric_alarm" "rds_cpu" {
  alarm_name          = "${local.name_prefix}-rds-cpu-high"
  namespace           = "AWS/RDS"
  metric_name         = "CPUUtilization"
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.rds_cpu_threshold_percent
  evaluation_periods  = 3
  period              = 300
  statistic           = "Average"
  dimensions          = { DBInstanceIdentifier = var.db_instance_id }
  alarm_description   = "RDS CPU above ${var.rds_cpu_threshold_percent}% for 15m"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
  treat_missing_data  = "breaching"
}

resource "aws_cloudwatch_metric_alarm" "rds_free_storage" {
  alarm_name          = "${local.name_prefix}-rds-free-storage-low"
  namespace           = "AWS/RDS"
  metric_name         = "FreeStorageSpace"
  comparison_operator = "LessThanThreshold"
  threshold           = var.rds_free_storage_threshold_bytes
  evaluation_periods  = 1
  period              = 300
  statistic           = "Average"
  dimensions          = { DBInstanceIdentifier = var.db_instance_id }
  alarm_description   = "RDS free storage below threshold"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
  treat_missing_data  = "breaching"
}

resource "aws_cloudwatch_metric_alarm" "rds_connections" {
  alarm_name          = "${local.name_prefix}-rds-connections-high"
  namespace           = "AWS/RDS"
  metric_name         = "DatabaseConnections"
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.rds_connections_threshold
  evaluation_periods  = 3
  period              = 300
  statistic           = "Average"
  dimensions          = { DBInstanceIdentifier = var.db_instance_id }
  alarm_description   = "RDS connections above ${var.rds_connections_threshold}"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
  treat_missing_data  = "notBreaching"
}

# ----------------------------------------------------------------------------
# ALB alarms (opt-in — ALB is controller-created, ARN suffix known post-deploy)
# ----------------------------------------------------------------------------
resource "aws_cloudwatch_metric_alarm" "alb_5xx" {
  count               = var.enable_alb_alarms ? 1 : 0
  alarm_name          = "${local.name_prefix}-alb-5xx-high"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HTTPCode_Target_5XX_Count"
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.alb_5xx_threshold
  evaluation_periods  = 2
  period              = 300
  statistic           = "Sum"
  dimensions          = { LoadBalancer = local.resolved_alb_arn_suffix }
  alarm_description   = "ALB target 5xx (covers API + SARIF-upload + billing-webhook HTTP failures at the edge)"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
  treat_missing_data  = "notBreaching"

  lifecycle {
    precondition {
      condition     = local.resolved_alb_arn_suffix != ""
      error_message = "enable_alb_alarms=true requires either alb_arn_suffix or alb_name so CloudWatch can target the ALB LoadBalancer dimension."
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "alb_latency" {
  count               = var.enable_alb_alarms ? 1 : 0
  alarm_name          = "${local.name_prefix}-alb-latency-high"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "TargetResponseTime"
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.alb_p99_latency_seconds
  evaluation_periods  = 3
  period              = 300
  extended_statistic  = "p99"
  dimensions          = { LoadBalancer = local.resolved_alb_arn_suffix }
  alarm_description   = "ALB p99 target response time above ${var.alb_p99_latency_seconds}s"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
  treat_missing_data  = "notBreaching"

  lifecycle {
    precondition {
      condition     = local.resolved_alb_arn_suffix != ""
      error_message = "enable_alb_alarms=true requires either alb_arn_suffix or alb_name so CloudWatch can target the ALB LoadBalancer dimension."
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "alb_unhealthy_hosts" {
  count               = var.enable_alb_alarms ? 1 : 0
  alarm_name          = "${local.name_prefix}-alb-unhealthy-hosts"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "UnHealthyHostCount"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  evaluation_periods  = 2
  period              = 60
  statistic           = "Maximum"
  dimensions          = { LoadBalancer = local.resolved_alb_arn_suffix }
  alarm_description   = "ALB has unhealthy targets"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
  treat_missing_data  = "notBreaching"

  lifecycle {
    precondition {
      condition     = local.resolved_alb_arn_suffix != ""
      error_message = "enable_alb_alarms=true requires either alb_arn_suffix or alb_name so CloudWatch can target the ALB LoadBalancer dimension."
    }
  }
}

# ----------------------------------------------------------------------------
# ALB availability alarms — the gap that let the 2026-07-14 outage run 8 days
# ----------------------------------------------------------------------------
# Every alarm above watches a TARGET-side signal. A total outage deregisters the
# targets, so there is no target left to report a 5xx and none to report itself
# unhealthy. All three sat in OK for eight days while the production API served
# nothing but 503s. These two watch signals a total outage actually moves.

resource "aws_cloudwatch_metric_alarm" "alb_elb_5xx" {
  count               = var.enable_alb_alarms ? 1 : 0
  alarm_name          = "${local.name_prefix}-alb-elb-5xx-high"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HTTPCode_ELB_5XX_Count"
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.alb_elb_5xx_threshold
  evaluation_periods  = 2
  period              = 300
  statistic           = "Sum"
  dimensions          = { LoadBalancer = local.resolved_alb_arn_suffix }
  alarm_description   = "ALB is generating 5xx itself (no healthy target to route to, or the LB is rejecting). Distinct from target 5xx: during the 2026-07-14 outage this metric carried 45,303/day while target 5xx showed 2."
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
  treat_missing_data  = "notBreaching"

  lifecycle {
    precondition {
      condition     = local.resolved_alb_arn_suffix != ""
      error_message = "enable_alb_alarms=true requires either alb_arn_suffix or alb_name so CloudWatch can target the ALB LoadBalancer dimension."
    }
  }
}

# Per-target-group healthy-host floor. HealthyHostCount is only published with
# the TargetGroup dimension, so this cannot be expressed as a LoadBalancer-only
# alarm. treat_missing_data is "breaching" on purpose: when a target group has
# no members at all the metric stops reporting entirely, and "no data about
# whether anything is serving" is precisely the state this alarm exists to
# catch — it is the condition that went unnoticed for eight days.
resource "aws_cloudwatch_metric_alarm" "alb_no_healthy_hosts" {
  for_each            = var.enable_alb_alarms ? var.alb_target_groups : {}
  alarm_name          = "${local.name_prefix}-alb-${each.key}-no-healthy-hosts"
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  evaluation_periods  = 2
  alarm_description   = "Target group ${each.key} has no healthy hosts, or has stopped reporting them entirely. Deregistered targets do NOT raise UnHealthyHostCount, so that alarm cannot see this state."
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
  treat_missing_data  = "breaching"

  # FILL(m1, 0) rather than a bare metric. When a target group empties
  # completely the ALB stops publishing HealthyHostCount at all, and a bare
  # metric alarm then has nothing to evaluate: measured on staging 2026-07-22,
  # a bare alarm with treat_missing_data="breaching" took 9m06s to reach ALARM
  # after the targets were removed, because CloudWatch waits out a long
  # absence window before concluding the data is really gone. FILL substitutes
  # an explicit 0 for the missing datapoints, so the alarm evaluates on the
  # normal 2x60s cadence instead. treat_missing_data stays "breaching" as a
  # backstop for the case where FILL itself returns nothing.
  metric_query {
    id          = "healthy"
    expression  = "FILL(m1, 0)"
    label       = "HealthyHostCount (absent => 0)"
    return_data = true
  }

  metric_query {
    id          = "m1"
    return_data = false

    metric {
      namespace   = "AWS/ApplicationELB"
      metric_name = "HealthyHostCount"
      period      = 60
      stat        = "Maximum"
      dimensions = {
        LoadBalancer = local.resolved_alb_arn_suffix
        TargetGroup  = each.value
      }
    }
  }

  lifecycle {
    precondition {
      condition     = local.resolved_alb_arn_suffix != ""
      error_message = "alb_target_groups requires alb_arn_suffix or alb_name so the alarm can pin both the LoadBalancer and TargetGroup dimensions."
    }
  }
}

# ----------------------------------------------------------------------------
# Synthetic uptime — Route53 health checks + alarms (no ALB ARN needed)
# ----------------------------------------------------------------------------
resource "aws_route53_health_check" "endpoint" {
  for_each          = var.synthetic_endpoints
  fqdn              = each.value.fqdn
  port              = 443
  type              = "HTTPS"
  resource_path     = each.value.resource_path
  request_interval  = 30
  failure_threshold = 3
  tags              = { Name = "${local.name_prefix}-synthetic-${each.key}" }
}

# Route53 health-check metrics are published in us-east-1.
resource "aws_cloudwatch_metric_alarm" "synthetic" {
  for_each            = var.synthetic_endpoints
  alarm_name          = "${local.name_prefix}-synthetic-${each.key}-down"
  namespace           = "AWS/Route53"
  metric_name         = "HealthCheckStatus"
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  evaluation_periods  = 2
  period              = 60
  statistic           = "Minimum"
  dimensions          = { HealthCheckId = aws_route53_health_check.endpoint[each.key].id }
  alarm_description   = "Synthetic check ${each.key} (${each.value.fqdn}${each.value.resource_path}) is failing"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
  treat_missing_data  = "breaching"
}
