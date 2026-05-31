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
  monthlyCost: 8400,
  costMath: "~1.4M users × $0.006/series/mo = $8,400",
  vendor: "Datadog",
};
