'use client';
import { createContext, useContext } from 'react';
import { FINAL_PHASE } from './use-see-it-run-sequence';

// Default = FINAL_PHASE so any consumer rendered without a provider
// (e.g. snapshot mode, isolated tests) shows the completed state.
export const SeeItRunPhaseContext = createContext<number>(FINAL_PHASE);

export function useSeeItRunPhase(): number {
  return useContext(SeeItRunPhaseContext);
}
