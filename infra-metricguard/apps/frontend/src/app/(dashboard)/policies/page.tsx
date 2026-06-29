// Plan 2 Inc 4 Task 4.8 — /policies orchestrator (RSC).
//
// This page is the parent for every Inc 4 client island:
//   - DriftRibbonWrapper  (Task 4.4 + 4.8 — sticky chip + diff drawer)
//   - ScopeMatrixCard     (Task 4.5 — pass/fail matrix; RSC w/ client rows)
//   - PolicySourcePanel   (Task 4.7 — collapsible YAML viewer; demoMode-aware)
//   - PolicyEmptyState    (Task 4.6 — starter-policy teaching block)
//   - ViolationToFindings (Task 4.6 — deep-link bridge per violation)
//
// The page itself stays RSC: it awaits license + results + demoMode in
// parallel, computes drift events server-side, and passes the serialized
// payload to client islands. No "use client" here.
//
// Colour tokens follow Plan 1 Inc 1 Task 1.6: `--mg-ok` / `--mg-danger` /
// `--mg-warn` (consumed via `text-[var(--mg-ok)]` Tailwind arbitrary values).
// The old `severity-resolved` / `severity-critical` shorthand has been
// retired here; tokens are theme-aware (dark + light) and match every other
// Inc-4 component.
//
// Plan 4 Phase 2 Task 10.x — `renderPoliciesPage` body lives in `./_render`
// because Next.js 15 rejects arbitrary named exports from Page modules
// (only `default`, `metadata`, `generateMetadata`, `generateStaticParams`,
// `runtime`, `dynamic`, `revalidate`, … are allowed). Underscore-prefixed
// siblings are ignored by the router and safe to host helpers.

export const dynamic = "force-dynamic";

import { PoliciesHeader, renderPoliciesPage } from "./_render";
import { ServiceUnavailable } from "@/components/dashboard/service-unavailable";

export default async function PoliciesPage() {
  try {
    return await renderPoliciesPage();
  } catch {
    return (
      <div className="space-y-6">
        <PoliciesHeader />
        <ServiceUnavailable surface="Policies" />
      </div>
    );
  }
}
