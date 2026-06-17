'use client';

// D3 — live-scan status pill for the /overview header.
//
// A small rounded pill with a pulsing dot + a label. The dot uses the shared
// `.mg-scan-pulse` keyframe class defined in globals.css, whose
// `@media (prefers-reduced-motion: reduce)` override sets `animation: none`,
// so the static final state (a solid dot, no JS branch) is handled in CSS.
// SSR-stable: no Date.now()/random in render — `label` is passed in.
export function ScanStatusPill({ label = 'Live' }: { label?: string }) {
  return (
    <span
      data-scan-status-pill
      className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/70 px-2.5 py-1 text-[11px] font-medium text-muted-foreground backdrop-blur"
    >
      <span
        data-scan-dot
        aria-hidden="true"
        className="mg-scan-pulse inline-block h-1.5 w-1.5 rounded-full bg-emerald-500"
      />
      {label}
    </span>
  );
}
