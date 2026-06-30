# ============================================================================
# WAF Module — Outputs
# ============================================================================

output "web_acl_arn" {
  description = "ARN of the WAF Web ACL"
  value       = aws_wafv2_web_acl.this.arn
}

output "web_acl_name" {
  description = "Name of the WAF Web ACL"
  value       = aws_wafv2_web_acl.this.name
}

output "web_acl_id" {
  description = "ID of the WAF Web ACL"
  value       = aws_wafv2_web_acl.this.id
}

output "web_acl_capacity" {
  description = "WCU capacity used by the Web ACL"
  value       = aws_wafv2_web_acl.this.capacity
}
