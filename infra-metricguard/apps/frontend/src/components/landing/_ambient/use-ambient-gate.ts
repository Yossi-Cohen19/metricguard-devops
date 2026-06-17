// src/components/landing/_ambient/use-ambient-gate.ts
import { useSyncExternalStore } from "react";

// Shared gate for all on-page ambient videos. Reads ?ambient=off / ?snapshot=true
// / prefers-reduced-motion via useSyncExternalStore (the M1B pattern in
// hero-xray/use-xray-snapshot-mode.ts) so consumers never need useSearchParams()
// and therefore never need a <Suspense> boundary.

const NOOP_SUBSCRIBE = () => () => {};

function readAmbientOff(): boolean {
  return new URLSearchParams(window.location.search).get("ambient") === "off";
}
function readSnapshotMode(): boolean {
  return new URLSearchParams(window.location.search).get("snapshot") === "true";
}
function readReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
function subscribeReducedMotion(callback: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", callback);
  return () => mq.removeEventListener("change", callback);
}

export interface AmbientGate {
  ambientOff: boolean;
  posterOnly: boolean;
}

export function useAmbientGate(): AmbientGate {
  const ambientOff = useSyncExternalStore(NOOP_SUBSCRIBE, readAmbientOff, () => false);
  const snapshot = useSyncExternalStore(NOOP_SUBSCRIBE, readSnapshotMode, () => false);
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
  return { ambientOff, posterOnly: snapshot || reducedMotion };
}
