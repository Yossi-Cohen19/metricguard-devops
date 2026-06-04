# Credits page — needs-repopulated-audit follow-ups (Plan 4 Phase 2 Inc 10)

Three /credits visual surfaces depend on populated state and cannot be
auto-tested by this increment. After a real org makes ≥1 Stripe test
purchase + redeems ≥1 coupon + runs ≥1 scan with a held reservation,
re-audit:

1. **CreditsHero reserved chip + ReservationsDrawer open animation** —
   rendered conditionally on `reserved > 0`.
2. **TanStack ledger populated path with multiple row types** —
   unit-tested with 3-row fixture (Task 10.3) but real-world rows have
   different timestamp clustering, longer references, mixed cases.
3. **AutoRefillToggle Switch under post-purchase `hasPriorPurchase=true`
   branch** — Task 10.x not in Phase 2 scope; surface tested in
   isolation but not end-to-end with a real Stripe ID.

All three are functionally covered or out-of-Phase-2-scope; this entry
tracks the perceptual-quality audit that requires populated state.

Phase 2 closes 3 of 12 Credits GAPs (GAPs 1+12 = Task 10.1; GAP 2 = Task 10.2;
GAP 3 = Task 10.3). The remaining 9 (GAPs 4-11 + duplicates) are MEDIUM/LOW
scope for Phase 3.
