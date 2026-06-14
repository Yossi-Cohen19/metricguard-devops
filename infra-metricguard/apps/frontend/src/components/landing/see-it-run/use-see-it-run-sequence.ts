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
    if (reducedMotion || started.current) return;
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
