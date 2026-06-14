import { useEffect, useRef, useState } from 'react';

export const FINAL_PHASE = 5;
const PHASE_DELAYS_MS = [600, 1400, 1400, 1600, 1400]; // idle→1,1→2,...,4→5

export interface SeeItRunState { phase: number; isComplete: boolean }

export function useSeeItRunSequence(
  { reducedMotion }: { reducedMotion: boolean },
): SeeItRunState {
  const [phase, setPhase] = useState(reducedMotion ? FINAL_PHASE : 0);
  const started = useRef(false);

  useEffect(() => {
    if (reducedMotion) {
      // Honors late-arriving reducedMotion (e.g. usePrefersReducedMotion
      // post-mount detection of ?snapshot=true or prefers-reduced-motion).
      // Mark started so a subsequent reducedMotion=false flip doesn't kick
      // the timeline off mid-flight — once you've shown the user the
      // completed state, replaying the animation would be jarring.
      started.current = true;
      setPhase(FINAL_PHASE);
      return;
    }
    if (started.current) return;
    started.current = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let elapsed = 0;
    for (let p = 1; p <= FINAL_PHASE; p++) {
      elapsed += PHASE_DELAYS_MS[p - 1];
      timers.push(setTimeout(() => setPhase(p), elapsed));
    }
    return () => timers.forEach(clearTimeout);
  }, [reducedMotion]);

  return { phase, isComplete: phase >= FINAL_PHASE };
}
