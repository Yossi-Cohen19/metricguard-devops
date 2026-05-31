# Third-Party Licenses

This file enumerates third-party packages whose licenses require explicit
attribution or non-standard review before shipping. Standard MIT/BSD/Apache-2.0
dependencies are not listed individually — see the lockfile for the full graph.

Per Spec §10 risk 5, any package with a non-MIT-compatible license MUST be
logged here BEFORE its first code import lands in `main`.

---

## gsap

- **Package:** gsap@^3.12.5 (installed at ^3.15+ via Task 1.4)
- **License:** Webflow Standard No-Charge License (NOT MIT)
- **License URL:** https://gsap.com/standard-license/
- **Use in MetricGuard:** Hero `components/hero/hero-x-ray.client.tsx` scanline timeline + neon-red dollar glow pulse. Confined to `components/hero/` per Spec §9.5 Increment 5 + §8.3 cinematic-D scope rule.
- **Non-compete clause:** Forbidden use is shipping a Webflow-competing visual animation builder. MetricGuard is a FinOps scanner — out of scope.
- **Confirmed:** legal review nod required before merging Increment 5 (Spec §10 risk 5).
