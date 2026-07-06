"use client";

import { Children, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function HeroRotate({
  children,
}: {
  children: React.ReactNode;
}) {
  const slides = useMemo(() => Children.toArray(children), [children]);
  const total = slides.length;
  const [index, setIndex] = useState(0);
  const showControls = total > 1;

  const next = () => setIndex((i) => (i + 1) % total);
  const prev = () => setIndex((i) => (i - 1 + total) % total);

  return (
    <div data-testid="hero-finding-pager">
      {showControls && (
        <div
          className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-full border border-neutral-700 bg-neutral-900/80 backdrop-blur text-xs font-mono text-neutral-300"
          aria-label="Worst finding pagination"
        >
          <button
            type="button"
            onClick={prev}
            aria-label="Previous finding"
            className="rounded-sm p-0.5 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <ChevronLeft className="h-3 w-3" />
          </button>
          <span aria-live="polite">{index + 1}/{total}</span>
          <button
            type="button"
            onClick={next}
            aria-label="Next finding"
            className="rounded-sm p-0.5 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <ChevronRight className="h-3 w-3" />
          </button>
        </div>
      )}
      <div className="relative">{slides[index]}</div>
    </div>
  );
}
