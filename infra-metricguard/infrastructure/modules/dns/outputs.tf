# ============================================================================
# DNS Module — Outputs
# ============================================================================

output "zone_id" {
  description = "Route53 hosted zone ID"
  value       = aws_route53_zone.this.zone_id
}

output "zone_name_servers" {
  description = "Name servers for the hosted zone (set these at your registrar)"
  value       = aws_route53_zone.this.name_servers
}

output "acm_certificate_arn" {
  description = "ARN of the validated ACM wildcard certificate"
  value       = aws_acm_certificate.this.arn
}

output "api_fqdn" {
  description = "Fully qualified domain name for the API"
  value       = "${var.api_subdomain}.${var.domain_name}"
}

output "dashboard_fqdn" {
  description = "Fully qualified domain name for the dashboard"
  value       = "${var.dashboard_subdomain}.${var.domain_name}"
}
