# ============================================================================
# WAF Module — MetricGuard v3
# ============================================================================
# AWS WAFv2 WebACL with managed rule groups:
# - AWS Core Rule Set (SQLi, XSS, path traversal)
# - Known Bad Inputs (Log4j, SSRF payloads)
# - IP Reputation (anonymous proxies, botnets)
# - Rate limiting per IP
# ============================================================================

locals {
  name_prefix = "${var.project_name}-${var.environment}"
  acl_name    = "${local.name_prefix}-waf"
}

# ----------------------------------------------------------------------------
# IP Set — Allowlist (office IPs, CI runners, etc.)
# ----------------------------------------------------------------------------
resource "aws_wafv2_ip_set" "allowlist" {
  count = length(var.ip_allowlist) > 0 ? 1 : 0

  name               = "${local.acl_name}-allowlist"
  scope              = "REGIONAL"
  ip_address_version = "IPV4"
  addresses          = var.ip_allowlist

  tags = { Name = "${local.acl_name}-allowlist" }
}

# ----------------------------------------------------------------------------
# Web ACL
# ----------------------------------------------------------------------------
resource "aws_wafv2_web_acl" "this" {
  name  = local.acl_name
  scope = "REGIONAL"

  default_action {
    allow {}
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "${local.acl_name}-metrics"
    sampled_requests_enabled   = true
  }

  # --- Rule 1: IP Allowlist (highest priority, skip all other rules) ---
  dynamic "rule" {
    for_each = length(var.ip_allowlist) > 0 ? [1] : []

    content {
      name     = "ip-allowlist"
      priority = 0

      action {
        allow {}
      }

      statement {
        ip_set_reference_statement {
          arn = aws_wafv2_ip_set.allowlist[0].arn
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "${local.acl_name}-allowlist"
        sampled_requests_enabled   = false
      }
    }
  }

  # --- Rule 2: Rate Limiting ---
  rule {
    name     = "rate-limit"
    priority = 1

    action {
      block {}
    }

    statement {
      rate_based_statement {
        limit              = var.rate_limit
        aggregate_key_type = "IP"
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${local.acl_name}-rate-limit"
      sampled_requests_enabled   = true
    }
  }

  # --- Rule 3: AWS Core Rule Set (SQLi, XSS, path traversal) ---
  rule {
    name     = "aws-core-rule-set"
    priority = 10

    override_action {
      none {}
    }

    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesCommonRuleSet"

        dynamic "scope_down_statement" {
          for_each = var.allow_prelaunch_body_route_exceptions ? [1] : []

          content {
            not_statement {
              statement {
                and_statement {
                  statement {
                    regex_match_statement {
                      field_to_match {
                        method {}
                      }
                      regex_string = "^(?:POST|PUT)$"
                      text_transformation {
                        priority = 0
                        type     = "NONE"
                      }
                    }
                  }

                  statement {
                    regex_match_statement {
                      field_to_match {
                        uri_path {}
                      }
                      regex_string = "^/api/(?:v1/sarif/upload|(?:v1|proxy)/integrations/[^/]+)$"
                      text_transformation {
                        priority = 0
                        type     = "NONE"
                      }
                    }
                  }

                  # These two authenticated API surfaces legitimately carry
                  # payloads that CRS body rules flag: LCFL provider configs may
                  # store loopback/in-network telemetry URLs, and scanner
                  # report uploads exceed CRS's 8 KiB body cap. The SaaS does
                  # not fetch provider URLs; it encrypts and stores them for
                  # the scanner to use later in the customer's execution
                  # environment. Uploads are still app-authenticated,
                  # size-limited, and parsed by the Go API; rate limiting,
                  # KnownBadInputs, IP reputation, and SQLi rules remain active.
                }
              }
            }
          }
        }
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${local.acl_name}-crs"
      sampled_requests_enabled   = true
    }
  }

  # --- Rule 4: Known Bad Inputs (Log4j, SSRF) ---
  rule {
    name     = "known-bad-inputs"
    priority = 20

    override_action {
      none {}
    }

    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesKnownBadInputsRuleSet"
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${local.acl_name}-bad-inputs"
      sampled_requests_enabled   = true
    }
  }

  # --- Rule 5: IP Reputation (anonymous proxies, botnets) ---
  rule {
    name     = "ip-reputation"
    priority = 30

    override_action {
      none {}
    }

    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesAmazonIpReputationList"
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${local.acl_name}-ip-reputation"
      sampled_requests_enabled   = true
    }
  }

  # --- Rule 6: SQLi-specific protection ---
  rule {
    name     = "sqli-protection"
    priority = 40

    override_action {
      none {}
    }

    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesSQLiRuleSet"
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${local.acl_name}-sqli"
      sampled_requests_enabled   = true
    }
  }

  tags = {
    Name        = local.acl_name
    Environment = var.environment
  }
}

# ----------------------------------------------------------------------------
# Associate WAF with ALB
# ----------------------------------------------------------------------------
resource "aws_wafv2_web_acl_association" "alb" {
  count = var.alb_arn != null && var.alb_arn != "" ? 1 : 0

  resource_arn = var.alb_arn
  web_acl_arn  = aws_wafv2_web_acl.this.arn
}

# ----------------------------------------------------------------------------
# WAF Logging to CloudWatch
# ----------------------------------------------------------------------------
resource "aws_cloudwatch_log_group" "waf" {
  count = var.enable_logging ? 1 : 0

  # WAF requires log group name to start with aws-waf-logs-
  name              = "aws-waf-logs-${local.acl_name}"
  retention_in_days = 30

  tags = { Name = "${local.acl_name}-logs" }
}

resource "aws_wafv2_web_acl_logging_configuration" "this" {
  count = var.enable_logging ? 1 : 0

  log_destination_configs = [aws_cloudwatch_log_group.waf[0].arn]
  resource_arn            = aws_wafv2_web_acl.this.arn

  logging_filter {
    default_behavior = "KEEP"

    filter {
      behavior    = "KEEP"
      requirement = "MEETS_ANY"

      condition {
        action_condition {
          action = "BLOCK"
        }
      }

      condition {
        action_condition {
          action = "COUNT"
        }
      }
    }
  }
}
