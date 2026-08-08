// Canned synthetic finding for demo/preview surfaces that intentionally
// showcase the X-Ray hero without uploading a real scan.
//
// The signed-in overview no longer uses this object for clean scan sets:
// zero real findings renders `<Hero variant="all-clean" />` so dashboard
// numbers stay truthful. Demo/preview callers can still pass this object to
// `<Hero variant="happy" demoData />`; `hero.tsx` overlays a `DEMO DATA`
// ribbon when `demoData === true`.
//
// Fixture details:
//   - Source repo: cortex (Grafana's open-source CNCF metrics backend)
//   - Rule: MG-GO-SSA-004 (Go SSA HTTP-response-path-as-label)
//   - Monthly impact: $325 (50K url_path values at Prometheus $0.0065/series/mo)
//   - Path: pkg/api/handlers.go:142
//   - Cardinality: 50K modeled series (url_path archetype default)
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
  ssaTrace: 'r.URL.Path → label → ~50K modeled series · validated_by: go_ssa',
  monthlyCost: 325,
  costWithheld: false,
  // costMath mirrors the live HeroFinding format produced in _hero-data.tsx
  // Formula mirrors the live HeroFinding format produced in _hero-data.tsx.
  costMath: '50,000 values x $0.0065/series/mo = $325/mo',
  vendor: 'Prometheus',
}) satisfies HeroFinding;
