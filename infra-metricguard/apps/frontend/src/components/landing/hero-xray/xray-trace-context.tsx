'use client';
import { createContext, useContext } from 'react';
import { XRAY_FINAL_PHASE, type XrayPhase } from './use-xray-trace-sequence';

export const XrayPhaseContext = createContext<XrayPhase>(XRAY_FINAL_PHASE);
export const XrayReducedMotionContext = createContext<boolean>(true);

export function useXrayPhase(): XrayPhase {
  return useContext(XrayPhaseContext);
}
export function useXrayReducedMotion(): boolean {
  return useContext(XrayReducedMotionContext);
}
