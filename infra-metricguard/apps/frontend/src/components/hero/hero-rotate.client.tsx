"use client";

import { Children, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import styles from "./hero-rotate.module.css";

const LS_KEY = "mg-hero-rotate-paused";

export function HeroRotate({
  children,
  intervalMs = 10_000,
}: {
  children: React.ReactNode;
  intervalMs?: number;
}) {
  const slides = useMemo(() => Children.toArray(children), [children]);
  const total = slides.length;
  const [index, setIndex] = useState(0);
  // rank=57: lazy initializer reading localStorage runs at SSR with no
  // localStorage available, so the server-rendered HTML always had
  // paused=false while the client's first paint could read paused=true
  // → hydration mismatch. Initialize to false (matches SSR), then sync
  // from localStorage in useEffect. Mirrors sprint-capacity-panel.client.tsx:51-55.
  const [paused, setPaused] = useState<boolean>(false);
  useEffect(() => {
    if (typeof window !== "undefined" && localStorage.getItem(LS_KEY) === "1") {
      setPaused(true);
    }
  }, []);
  const reducedMotion = useReducedMotion();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const showControls = total > 1;

  useEffect(() => {
    if (reducedMotion || paused || total <= 1) return;
    const el = rootRef.current?.querySelector(`.${styles.progressFill}`);
    if (!el) return;
    const onEnd = () => setIndex((i) => (i + 1) % total);
    el.addEventListener("animationend", onEnd);
    return () => el.removeEventListener("animationend", onEnd);
  }, [reducedMotion, paused, total, index]);

  useEffect(() => {
    const onVis = () => { if (document.hidden) setPaused(true); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const togglePause = () => {
    setPaused((p) => {
      const next = !p;
      localStorage.setItem(LS_KEY, next ? "1" : "0");
      return next;
    });
  };

  const next = () => { setPaused(true); localStorage.setItem(LS_KEY, "1"); setIndex((i) => (i + 1) % total); };
  const prev = () => { setPaused(true); localStorage.setItem(LS_KEY, "1"); setIndex((i) => (i - 1 + total) % total); };

  return (
    <div ref={rootRef} className={styles.rotateRoot} data-paused={paused} data-rm={reducedMotion}>
      {showControls && (
        <div
          className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-full border border-neutral-700 bg-neutral-900/80 backdrop-blur text-xs font-mono text-neutral-300"
          aria-label="Worst finding pagination"
        >
          <button type="button" onClick={prev} aria-label="Previous finding" className="hover:text-white">
            <ChevronLeft className="h-3 w-3" />
          </button>
          {!reducedMotion && (
            <span aria-live="polite">{index + 1}/{total}</span>
          )}
          <button type="button" onClick={next} aria-label="Next finding" className="hover:text-white">
            <ChevronRight className="h-3 w-3" />
          </button>
          {!reducedMotion && (
            <div className={styles.progressTrack} aria-hidden="true" key={`${index}-${paused}`}>
              <div
                className={styles.progressFill}
                style={{ animationDuration: `${intervalMs}ms` }}
              />
            </div>
          )}
          <button
            type="button"
            onClick={togglePause}
            aria-label={paused ? "Resume auto-rotate" : "Pause auto-rotate"}
            className="hover:text-white"
          >
            {paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
          </button>
        </div>
      )}
      <div className="relative">{slides[index]}</div>
    </div>
  );
}

function useReducedMotion() {
  const [rm, setRm] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setRm(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setRm(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return rm;
}
