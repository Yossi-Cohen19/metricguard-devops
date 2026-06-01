// Plan 2 Inc 4 Task 4.8 — getDemoMode helper.
//
// Server-side accessor that returns whether Demo Mode is active for the
// current request. Pages use this to decide whether to anonymize policy
// YAML / repo names / hashes before rendering (Spec §8.2(a)).
//
// Implementation note: Spec §8.2(a) defers the canonical Demo Mode
// source-of-truth to Inc 6 (Settings) — at that point the cookie may be
// replaced or augmented by an org-scoped setting. Until then we re-use
// the existing `readDemoModeCookie` server action so we have ONE place
// reading the `mg-demo-mode` cookie, and Inc 6 only has to swap that
// implementation without touching every page import. Keeping the helper
// here also matches the plan literal's `src/lib/demo-mode/get-demo-mode.ts`
// import path expected by Task 4.8 and downstream Increments.

import { readDemoModeCookie } from "@/lib/demo-mode/actions";

/**
 * Returns `true` when the request is in Demo Mode and rendering must be
 * anonymized. Falls back to `false` on any read error so the operator
 * never sees a broken page; an Inc 6 Settings reconciliation will replace
 * this fallback with a typed error path.
 */
export async function getDemoMode(): Promise<boolean> {
  try {
    return await readDemoModeCookie();
  } catch {
    return false;
  }
}
