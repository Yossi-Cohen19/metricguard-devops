# ============================================================================
# DNS Module — MetricGuard v3
# ============================================================================
# Route53 hosted zone, ACM wildcard certificate with DNS validation,
# and alias records for ALB-backed services.
# ============================================================================

locals {
  name_prefix                      = "${var.project_name}-${var.environment}"
  additional_api_alb_dns_name      = var.additional_api_alb_dns_name != "" ? var.additional_api_alb_dns_name : var.api_alb_dns_name
  additional_api_alb_zone_id       = var.additional_api_alb_zone_id != "" ? var.additional_api_alb_zone_id : var.api_alb_zone_id
  additional_frontend_alb_dns_name = var.additional_frontend_alb_dns_name != "" ? var.additional_frontend_alb_dns_name : var.frontend_alb_dns_name
  additional_frontend_alb_zone_id  = var.additional_frontend_alb_zone_id != "" ? var.additional_frontend_alb_zone_id : var.frontend_alb_zone_id
}

# ----------------------------------------------------------------------------
# Route53 Hosted Zone
# ----------------------------------------------------------------------------
resource "aws_route53_zone" "this" {
  name    = var.domain_name
  comment = "${var.project_name} ${var.environment} DNS zone"

  tags = {
    Name        = var.domain_name
    Environment = var.environment
  }
}

# ----------------------------------------------------------------------------
# ACM Wildcard Certificate (*.domain + apex)
# ----------------------------------------------------------------------------
resource "aws_acm_certificate" "this" {
  domain_name               = var.domain_name
  subject_alternative_names = ["*.${var.domain_name}"]
  validation_method         = "DNS"

  tags = {
    Name        = "${local.name_prefix}-wildcard"
    Environment = var.environment
  }

  lifecycle {
    create_before_destroy = true
  }
}

# DNS validation records
resource "aws_route53_record" "cert_validation" {
  for_each = {
    for dvo in aws_acm_certificate.this.domain_validation_options : dvo.domain_name => {
      name   = dvo.resource_record_name
      type   = dvo.resource_record_type
      record = dvo.resource_record_value
    }
  }

  zone_id         = aws_route53_zone.this.zone_id
  name            = each.value.name
  type            = each.value.type
  records         = [each.value.record]
  ttl             = 60
  allow_overwrite = true
}

# Wait for certificate to be issued
resource "aws_acm_certificate_validation" "this" {
  certificate_arn         = aws_acm_certificate.this.arn
  validation_record_fqdns = [for record in aws_route53_record.cert_validation : record.fqdn]

  timeouts {
    create = "10m"
  }
}

# ----------------------------------------------------------------------------
# DNS Alias Records (A records pointing to ALBs)
# Only created when ALB DNS values are provided
# ----------------------------------------------------------------------------
resource "aws_route53_record" "api" {
  count = var.api_alb_dns_name != "" ? 1 : 0

  zone_id = aws_route53_zone.this.zone_id
  name    = "${var.api_subdomain}.${var.domain_name}"
  type    = "A"

  alias {
    name                   = var.api_alb_dns_name
    zone_id                = var.api_alb_zone_id
    evaluate_target_health = true
  }
}

resource "aws_route53_record" "additional_api" {
  for_each = local.additional_api_alb_dns_name != "" ? toset(var.additional_api_subdomains) : []

  zone_id         = aws_route53_zone.this.zone_id
  name            = "${each.value}.${var.domain_name}"
  type            = "A"
  allow_overwrite = true

  alias {
    name                   = local.additional_api_alb_dns_name
    zone_id                = local.additional_api_alb_zone_id
    evaluate_target_health = true
  }
}

resource "aws_route53_record" "dashboard" {
  count = var.frontend_alb_dns_name != "" ? 1 : 0

  zone_id = aws_route53_zone.this.zone_id
  name    = "${var.dashboard_subdomain}.${var.domain_name}"
  type    = "A"

  alias {
    name                   = var.frontend_alb_dns_name
    zone_id                = var.frontend_alb_zone_id
    evaluate_target_health = true
  }
}

resource "aws_route53_record" "additional_frontend" {
  for_each = local.additional_frontend_alb_dns_name != "" ? toset(var.additional_frontend_subdomains) : []

  zone_id         = aws_route53_zone.this.zone_id
  name            = "${each.value}.${var.domain_name}"
  type            = "A"
  allow_overwrite = true

  alias {
    name                   = local.additional_frontend_alb_dns_name
    zone_id                = local.additional_frontend_alb_zone_id
    evaluate_target_health = true
  }
}

# Apex (zone-root) alias → frontend ALB. The app is canonical at the apex
# (metricguard.io); dashboard.metricguard.io is kept as a host that 301-redirects
# to the apex (handled in the Next.js middleware). Zone-apex records MUST be an
# ALIAS, not a CNAME.
resource "aws_route53_record" "apex" {
  count = var.frontend_alb_dns_name != "" ? 1 : 0

  zone_id = aws_route53_zone.this.zone_id
  name    = var.domain_name
  type    = "A"

  alias {
    name                   = var.frontend_alb_dns_name
    zone_id                = var.frontend_alb_zone_id
    evaluate_target_health = true
  }
}
