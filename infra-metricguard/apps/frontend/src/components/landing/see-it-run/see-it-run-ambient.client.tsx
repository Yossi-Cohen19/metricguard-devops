"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

// M6 — Higgsfield see-it-run ambient loop. Same shape as the hero ambient
// (hero-ambient.client.tsx): pure atmosphere BEHIND the terminal, never
// replacing it. The SeeItRun terminal foreground stays real DOM; this layer is
// pointer-events:none, z-0, aria-hidden, and at a LOWER opacity than the hero
// ambient so the terminal text stays readable on top. Kept self-contained (not
// shared with the hero component) per the M6 handover's "separate path" intent,
// so the already-shipped M5 surface is untouched. Gates read via
// useSyncExternalStore (NO useSearchParams -> no <Suspense> needed).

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

export function SeeItRunAmbient() {
  const ambientOff = useSyncExternalStore(NOOP_SUBSCRIBE, readAmbientOff, () => false);
  const snapshot = useSyncExternalStore(NOOP_SUBSCRIBE, readSnapshotMode, () => false);
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const posterOnly = snapshot || reducedMotion;

  // One-shot IntersectionObserver — defer play() until the see-it-run band
  // scrolls into view (it sits well below the fold, so this genuinely saves
  // bandwidth until the user reaches it).
  useEffect(() => {
    if (ambientOff || posterOnly) return;
    const video = videoRef.current;
    if (!video) return;

    const tryPlay = () => {
      void video.play?.()?.catch(() => {
        /* autoplay can be blocked by the UA; poster stays as the fallback */
      });
    };

    if (typeof IntersectionObserver === "undefined") {
      tryPlay();
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            tryPlay();
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.1 },
    );
    observer.observe(video);
    return () => observer.disconnect();
  }, [ambientOff, posterOnly]);

  if (ambientOff) return null;

  return (
    <div
      data-testid="see-it-run-ambient"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden opacity-25"
    >
      {posterOnly ? (
        // Plain <img> (not next/image): a decorative, fixed local poster filling
        // an inset-0 cover. next/image would add optimizer overhead with no
        // LCP/SEO value for a purely atmospheric background.
        <img
          data-testid="see-it-run-ambient-poster"
          src="/see-it-run-ambient/poster.png"
          alt=""
          className="h-full w-full object-cover"
        />
      ) : (
        <video
          ref={videoRef}
          data-testid="see-it-run-ambient-video"
          poster="/see-it-run-ambient/poster.png"
          loop
          muted
          playsInline
          preload="metadata"
          className="h-full w-full object-cover"
        >
          <source src="/see-it-run-ambient/loop.webm" type="video/webm" />
          <source src="/see-it-run-ambient/loop.mp4" type="video/mp4" />
        </video>
      )}
    </div>
  );
}
