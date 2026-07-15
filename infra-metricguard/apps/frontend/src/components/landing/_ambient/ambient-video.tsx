// src/components/landing/_ambient/ambient-video.tsx
"use client";

import { useEffect, useRef } from "react";
import { useAmbientGate } from "./use-ambient-gate";

export interface AmbientVideoProps {
  /** testid base — container is `${testId}`, video `${testId}-video`, poster `${testId}-poster` */
  testId: string;
  /** public asset dir, e.g. "/hero-ambient" (loop.webm, loop.mp4, poster.png live under it) */
  srcDir: string;
  /** Tailwind opacity utility, e.g. "opacity-40" — appended last so output is deterministic */
  opacityClassName: string;
  /** Optional low-byte poster for an above-the-fold video LCP candidate. */
  videoPosterSrc?: string;
  /** Delay decorative playback so the first user interaction gets the main thread. */
  playDelayMs?: number;
}

// Shared atmosphere video. Decorative only (pointer-events:none, z-0, aria-hidden).
// A PERSISTENT IntersectionObserver plays the video when its section enters the
// viewport and PAUSES it when it leaves — so multiple on-page ambient videos
// never decode off-screen simultaneously (the prerequisite for a third video).
export function AmbientVideo({
  testId,
  srcDir,
  opacityClassName,
  videoPosterSrc,
  playDelayMs = 0,
}: AmbientVideoProps) {
  const { ambientOff, posterOnly } = useAmbientGate();
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (ambientOff || posterOnly) return;
    const video = videoRef.current;
    if (!video) return;

    const tryPlay = () => {
      void video.play?.()?.catch(() => {
        /* autoplay may be blocked by the UA; the poster stays as the fallback */
      });
    };

    let observer: IntersectionObserver | undefined;
    const startPlaybackGate = () => {
      if (typeof IntersectionObserver === "undefined") {
        tryPlay();
        return;
      }

      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) tryPlay();
            else video.pause?.();
          }
        },
        { threshold: 0.1 },
      );
      observer.observe(video);
    };

    let timer: number | undefined;
    if (playDelayMs > 0) timer = window.setTimeout(startPlaybackGate, playDelayMs);
    else startPlaybackGate();
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      observer?.disconnect();
    };
  }, [ambientOff, playDelayMs, posterOnly]);

  if (ambientOff) return null;

  return (
    <div
      data-testid={testId}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 z-0 overflow-hidden ${opacityClassName}`}
    >
      {posterOnly ? (
        <img
          data-testid={`${testId}-poster`}
          src={`${srcDir}/poster.png`}
          alt=""
          className="h-full w-full object-cover"
        />
      ) : (
        <video
          ref={videoRef}
          data-testid={`${testId}-video`}
          poster={videoPosterSrc}
          loop
          muted
          playsInline
          preload="metadata"
          className="h-full w-full object-cover"
        >
          <source src={`${srcDir}/loop.webm`} type="video/webm" />
          <source src={`${srcDir}/loop.mp4`} type="video/mp4" />
        </video>
      )}
    </div>
  );
}
