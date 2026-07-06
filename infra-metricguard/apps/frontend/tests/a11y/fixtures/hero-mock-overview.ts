import type { HeroFinding } from "@/components/hero/hero";

export const HERO_FIXTURE: HeroFinding = {
  id: "f_fixture",
  file: "acme-platform/billing/handlers.go",
  line: 234,
  language: "go",
  ruleId: "MG-GO-SSA-PARAM",
  code: "func handleCharge(user User, namespace string, podName string, containerName string, tableName string) {\n  metrics.WithLabelValues(namespace, podName, containerName, tableName, user.ID, request.Header.Get(\"X-Account-ID\")).Inc()\n}",
  dangerVar: "user.ID",
  ssaTrace: "user.ID → labels.user_id → [∞ cardinality]",
  monthlyCost: 650,
  costMath: "100,000 values x $0.0065/series/mo = $650/mo",
  vendor: "Prometheus",
  classification: "TRUE_DANGER",
  ssaSink: "WithLabelValues(..., user.ID, X-Account-ID)",
  matchedGate: "Go SSA: unbounded request identity reaches metric label",
  category: "unbounded_metric_label",
  labelName: "user_id",
  metricName: "billing_charge_total",
  traceSteps: [
    "Source: user.ID and X-Account-ID enter the request handler.",
    "Propagation: values flow through WithLabelValues label arguments.",
    "Sink: billing_charge_total emits unbounded identity labels.",
  ],
};
