'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function FeatureMatrixSticky({ children }: { children: ReactNode }) {
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const [pinned, setPinned] = useState(false);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      ([entry]) => setPinned(!entry.isIntersecting),
      { rootMargin: '-1px 0px 0px 0px', threshold: [0, 1] },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, []);

  return (
    <div className="relative">
      <div ref={sentinelRef} aria-hidden className="absolute -top-px h-px w-px" />
      <div
        data-pinned={pinned}
        className={cn(
          'sticky top-0 z-20 transition-shadow',
          pinned && 'shadow-[0_1px_0_0_var(--border)]',
        )}
      >
        {/* The first child is expected to be the matrix; the sticky shadow only fires when scrolled. */}
      </div>
      {children}
    </div>
  );
}
