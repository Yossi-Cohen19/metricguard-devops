'use client';

import { Children, type ReactNode } from 'react';
import { LazyMotion, domAnimation, m, useReducedMotion } from 'motion/react';
import { DURATION, EASE } from '@/lib/motion';

const container = {
  hidden: { opacity: 1 },
  show: { opacity: 1, transition: { staggerChildren: 0.06, delayChildren: 0.05 } },
};
const row = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: DURATION.fast, ease: EASE.outQuart } },
};

export function QuickWinsStagger({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  if (reduced) return <ol className="divide-y divide-border">{children}</ol>;
  return (
    <LazyMotion features={domAnimation} strict>
      <m.ol className="divide-y divide-border" variants={container} initial="hidden" animate="show">
        {Children.map(children, (child, i) => (
          <m.li key={i} variants={row} className="contents">{child}</m.li>
        ))}
      </m.ol>
    </LazyMotion>
  );
}
