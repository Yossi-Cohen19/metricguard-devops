# ============================================================================
# Monitoring Module — Outputs
# ============================================================================

output "alerts_topic_arn" {
  description = "SNS topic ARN that all alarms route to (on-call)."
  value       = aws_sns_topic.alerts.arn
}

output "synthetic_health_check_ids" {
  description = "Route53 health-check IDs keyed by synthetic endpoint name."
  value       = { for k, hc in aws_route53_health_check.endpoint : k => hc.id }
}
