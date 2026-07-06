import type { HeroFinding } from "@/components/hero/hero";

export const HERO_FIXTURE: HeroFinding = {
  id: "f_fixture",
  file: "acme-platform/billing/handlers.go",
  line: 234,
  language: "go",
  ruleId: "MG-GO-SSA-PARAM",
  code: "func handleCharge(user User) {\n  metrics.WithLabel(\"user_id\", user.ID).Inc()\n}",
  dangerVar: "user.ID",
  ssaTrace: "user.ID → labels.user_id → [∞ cardinality]",
  monthlyCost: 650,
  costMath: "100,000 values x $0.0065/series/mo = $650/mo",
  vendor: "Prometheus",
};
