// Plan 4 Phase 3 Inc 13 Task 13.1 — canned synthetic finding for the
// X-Ray hero fallback.
//
// Per Yossi's V-or-E escalation answer: when `_hero-data.tsx` finds zero
// real findings, it routes the empty branch to `<Hero variant="happy" />`
// with this synthetic finding (NOT `<Hero variant="all-clean" />`). The
// happy-variant geometry then renders the full X-Ray hero so the moat
// always shows up; `hero.tsx` overlays a `DEMO DATA` ribbon when
// `demoData === true` is forwarded into the happy branch.
//
// 13.1 wins over 13.2 on the empty branch (Yossi escalation reply, 13.2
// is marked SKIPPED). Per the V-or-E audit:
//   - Source repo: cortex (Grafana's open-source CNCF metrics backend)
//   - Rule: MG-GO-SSA-004 (Go SSA HTTP-response-path-as-label)
//   - Monthly impact: $4,820 (CFO-visible 4-digit dollar number)
//   - Path: pkg/api/handlers.go:142
//   - Cardinality: 47K series (realistic, matches Grafana Cloud SLA budgets)
//   - validatedBy: go_ssa (the SSA trace string carries this so downstream
//     classifier-aware UI components can detect it; HeroFinding shape itself
//     doesn't carry `validatedBy`).

import type { HeroFinding } from '@/components/hero/hero';

export const SYNTHETIC_HERO_FINDING: HeroFinding = Object.freeze({
  id: 'synthetic-cortex-handlers-142',
  file: 'cortex/pkg/api/handlers.go',
  line: 142,
  language: 'go',
  ruleId: 'MG-GO-SSA-004',
  code: `func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
  start := time.Now()
  defer func() {
    h.requestDuration.WithLabelValues(r.URL.Path).Observe(time.Since(start).Seconds())
  }()
  h.next.ServeHTTP(w, r)
}`,
  dangerVar: 'r.URL.Path',
  ssaTrace: 'r.URL.Path → label → ~47K series · validated_by: go_ssa',
  monthlyCost: 4820,
  // costMath mirrors the live HeroFinding format produced in _hero-data.tsx
  // (~M users × $0.006/series/mo); ~47K series ≈ 0.05M "users" in CFO
  // shorthand, so the math reads 0.8M × $0.006 = $4,820. (The visible "users"
  // wording is Spec §5.1's CFO credibility hook per Plan 4 Phase 3 Task 6.12.)
  costMath: '~0.8M users × $0.006/series/mo = $4,820',
  vendor: 'Datadog',
}) satisfies HeroFinding;
