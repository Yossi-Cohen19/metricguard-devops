'use client';

import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';

export interface FeatureMatrixStickyProps {
  children: ReactNode;
}

// Task 2.9 — Spec §5.4 sticky header. Replaces an IntersectionObserver-based
// approach (untestable in jsdom + not visibly firing) with a pure CSS sticky
// applied to the inner <thead>. top-16 clears the 4rem global nav (same
// pattern as shadcn DataTable headers).
const STICKY_CLS = 'sticky top-16 z-20 bg-[var(--mg-bg)] backdrop-blur';

function injectStickyClass(node: ReactNode): ReactNode {
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<{ className?: string; children?: ReactNode }>;
  if (el.type === 'thead') {
    const existing = el.props.className ?? '';
    return cloneElement(el, { className: `${existing} ${STICKY_CLS}`.trim() });
  }
  if (el.props?.children) {
    return cloneElement(el, {
      children: Children.map(el.props.children, injectStickyClass),
    } as Partial<typeof el.props>);
  }
  return el;
}

export function FeatureMatrixSticky({ children }: FeatureMatrixStickyProps) {
  return (
    <div className="feature-matrix-sticky-wrapper">
      {Children.map(children, injectStickyClass)}
    </div>
  );
}
