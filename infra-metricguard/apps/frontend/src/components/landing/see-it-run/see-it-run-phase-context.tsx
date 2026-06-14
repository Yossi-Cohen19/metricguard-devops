'use client';
import { createContext, useContext } from 'react';
import { FINAL_PHASE } from './use-see-it-run-sequence';

// Default = FINAL_PHASE so any consumer rendered without a provider
// (e.g. snapshot mode, isolated tests, SSR) shows the completed state.
export const SeeItRunPhaseContext = createContext<number>(FINAL_PHASE);

// Default = true so consumers rendered without a provider skip the
// count-up animation and render the final value synchronously —
// matches the static-complete default of the phase context.
export const SeeItRunReducedMotionContext = createContext<boolean>(true);

export function useSeeItRunPhase(): number {
  return useContext(SeeItRunPhaseContext);
}

export function useSeeItRunReducedMotion(): boolean {
  return useContext(SeeItRunReducedMotionContext);
}
