'use client';

import dynamic from 'next/dynamic';

export const CodeDiff = dynamic(
  () => import('@/components/dashboard/code-diff').then((m) => m.CodeDiff),
  {
    ssr: false,
    loading: () => (
      <div
        aria-hidden="true"
        className="h-64 animate-pulse rounded-lg border bg-muted/20"
      />
    ),
  },
);
