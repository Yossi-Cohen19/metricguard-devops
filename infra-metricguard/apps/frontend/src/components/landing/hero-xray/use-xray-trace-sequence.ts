import { useEffect, useState } from 'react';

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
// travel source → param → sink before the verdict lights (2026-06-27: ~2.7×
// the original 60/220/220/280/180 timing, per landing-polish feedback).
const STEP_MS: Partial<Record<XrayPhase, number>> = {
  idle: 140,
  pulse_source: 620,
  pulse_param: 620,
  pulse_sink: 720,
  critical_lit: 340,
};

export interface UseXrayTraceSequenceOpts {
  reducedMotion: boolean;
  visible: boolean;
  key: string;
}

export function useXrayTraceSequence(opts: UseXrayTraceSequenceOpts): { phase: XrayPhase } {
  const { reducedMotion, visible, key } = opts;
  const [phase, setPhase] = useState<XrayPhase>(reducedMotion ? XRAY_FINAL_PHASE : 'idle');

  useEffect(() => {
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
