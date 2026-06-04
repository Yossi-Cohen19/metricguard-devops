// Plan 4 Phase 3 Inc 13 Tasks 13.12 + 13.13 — runtime feature flags.
//
// Today only the Canva integration is gated. The disabled-and-noisy
// Share2 button in hero.tsx (13.12) and the footer CTA on /overview
// (13.13) both stop rendering until `NEXT_PUBLIC_FEATURE_CANVA=1` is
// set in the deploy.
//
// Next.js inlines `process.env.NEXT_PUBLIC_*` at build time so this
// helper works identically in RSC and client component contexts.

export function isCanvaEnabled(): boolean {
  return process.env.NEXT_PUBLIC_FEATURE_CANVA === '1';
}
