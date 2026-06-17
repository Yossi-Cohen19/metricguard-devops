import { useEffect, useRef, useState } from "react";

export const S2S_STEP_MS = 600;
// 5 gates (steps 1..5) + the verdict resolve (step 6).
export const S2S_FINAL_STEP = 6;

export interface SourceToSinkSequenceOptions {
  reducedMotion: boolean;
  visible: boolean;
  replayKey: number;
}

export function useSourceToSinkSequence({
  reducedMotion,
  visible,
  replayKey,
}: SourceToSinkSequenceOptions): { step: number; isFinal: boolean } {
  const [step, setStep] = useState(reducedMotion ? S2S_FINAL_STEP : 0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (reducedMotion) {
      setStep(S2S_FINAL_STEP);
      return;
    }
    if (!visible) {
      setStep(0);
      return;
    }
    setStep(0);
    let s = 0;
    const tick = () => {
      s += 1;
      setStep(s);
      if (s < S2S_FINAL_STEP) {
        timerRef.current = setTimeout(tick, S2S_STEP_MS);
      }
    };
    timerRef.current = setTimeout(tick, S2S_STEP_MS);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [reducedMotion, visible, replayKey]);

  return { step, isFinal: step >= S2S_FINAL_STEP };
}
