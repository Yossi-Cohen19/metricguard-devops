"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

// M5 — Higgsfield hero ambient loop. Pure atmosphere behind <HeroXray />:
// pointer-events:none, z-0, low opacity, aria-hidden. The page is fully
// functional with this layer removed (or the asset files absent). All three
// gates read via useSyncExternalStore — copying the M1B pattern in
// hero-xray/use-xray-snapshot-mode.ts — so the component does NOT need a
// <Suspense> boundary the way useSearchParams() would force.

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

export function HeroAmbient() {
  // `?ambient=off` and `?snapshot=true` never change without a navigation, so a
  // no-op subscribe is sufficient; reduced-motion can flip live, so it gets a
  // real matchMedia change subscription. Server snapshot is always false.
  const ambientOff = useSyncExternalStore(NOOP_SUBSCRIBE, readAmbientOff, () => false);
  const snapshot = useSyncExternalStore(NOOP_SUBSCRIBE, readSnapshotMode, () => false);
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const posterOnly = snapshot || reducedMotion;

  // One-shot IntersectionObserver — defer play() until the hero scrolls into
  // view so the autoplay doesn't compete for bandwidth above the fold (the M3
  // lesson). The hero is above the fold so this fires on first paint in
  // practice, but the deferral is correct for the scrolled-past-on-load case.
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
      data-testid="hero-ambient"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden opacity-40"
    >
      {posterOnly ? (
        // Plain <img> (not next/image) on purpose: a decorative, fixed local
        // poster filling an inset-0 cover. next/image would add layout/optimizer
        // overhead with no LCP/SEO value for a purely atmospheric background.
        <img
          data-testid="hero-ambient-poster"
          src="/hero-ambient/poster.png"
          alt=""
          className="h-full w-full object-cover"
        />
      ) : (
        <video
          ref={videoRef}
          data-testid="hero-ambient-video"
          poster="/hero-ambient/poster.png"
          loop
          muted
          playsInline
          preload="metadata"
          className="h-full w-full object-cover"
        >
          <source src="/hero-ambient/loop.webm" type="video/webm" />
          <source src="/hero-ambient/loop.mp4" type="video/mp4" />
        </video>
      )}
    </div>
  );
}
