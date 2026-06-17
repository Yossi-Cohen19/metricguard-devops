'use client';

import { useCountUp } from '@/lib/motion/use-count-up';

// D3 — client island for the /overview KPI strip count-up.
//
// KpiStrip/Cell stay server components; this is the only 'use client' leaf.
// useCountUp returns 0 on the first client render under normal motion — which
// matches the SSR-rendered 0 — then ramps to `value` via requestAnimationFrame,
// so there's no hydration mismatch. Under prefers-reduced-motion the hook snaps
// straight to `value` (the static final state). No Date.now()/random in render.
export function CountUpValue({ value, durationMs }: { value: number; durationMs?: number }) {
  const n = useCountUp(value, { durationMs });
  return <>{n.toLocaleString()}</>;
}
