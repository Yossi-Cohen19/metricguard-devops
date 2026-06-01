'use client';

import { motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useEffect, useState } from 'react';

export interface EnterpriseCardScaleInProps {
  children: ReactNode;
}

export function EnterpriseCardScaleIn({ children }: EnterpriseCardScaleInProps) {
  const prefersReduced = useReducedMotion();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const durationMs = prefersReduced ? 0.01 : 320;

  return (
    <motion.div
      data-motion-duration={String(durationMs)}
      initial={{ scale: 0.96, opacity: 0 }}
      animate={mounted ? { scale: 1, opacity: 1 } : { scale: 0.96, opacity: 0 }}
      transition={{ duration: durationMs / 1000, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}
