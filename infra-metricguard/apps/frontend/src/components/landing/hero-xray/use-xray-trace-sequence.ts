import { useLayoutEffect, useState } from 'react';

export const XRAY_PHASES = [
  'idle',
  'pulse_source',
  'pulse_param',
  'pulse_sink',
  'critical_lit',
  'cost_counted',
] as const;
export type XrayPhase = (typeof XRAY_PHASES)[number];
export const XRAY_FINAL_PHASE: XrayPhase = 'cost_counted';

// Dwell per phase, ms. Deliberately slow so the eye can follow the red dot
// travel source → param → sink before the verdict lights (2026-06-27: nudged
// up again to ~3.4× the original 60/220/220/280/180, per landing feedback).
const STEP_MS: Partial<Record<XrayPhase, number>> = {
  idle: 180,
  pulse_source: 800,
  pulse_param: 800,
  pulse_sink: 900,
  critical_lit: 420,
};

export interface UseXrayTraceSequenceOpts {
  reducedMotion: boolean;
  visible: boolean;
  key: string;
}

export function useXrayTraceSequence(opts: UseXrayTraceSequenceOpts): { phase: XrayPhase } {
  const { reducedMotion, visible, key } = opts;
  const [phase, setPhase] = useState<XrayPhase>(reducedMotion ? XRAY_FINAL_PHASE : 'idle');

  useLayoutEffect(() => {
    if (reducedMotion) {
      setPhase(XRAY_FINAL_PHASE);
      return;
    }
    if (!visible) {
      setPhase('idle');
      return;
    }
    setPhase('idle');
    const timers: ReturnType<typeof setTimeout>[] = [];
    let elapsed = 0;
    for (let i = 0; i < XRAY_PHASES.length - 1; i++) {
      const current = XRAY_PHASES[i];
      const next = XRAY_PHASES[i + 1];
      elapsed += STEP_MS[current] ?? 0;
      timers.push(setTimeout(() => setPhase(next), elapsed));
    }
    return () => timers.forEach(clearTimeout);
  }, [reducedMotion, visible, key]);

  return { phase };
}
