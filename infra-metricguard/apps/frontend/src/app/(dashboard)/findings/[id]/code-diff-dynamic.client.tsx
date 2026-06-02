'use client';

// Audit batch rank=17 — dynamic-import wrapper for CodeDiff.
//
// CodeDiff pulls in react-syntax-highlighter + the Prism oneDark theme bundle
// (~85 KB gzipped). On /findings/[id] the existing render gate (page.tsx
// around line 470) already skips the component when neither code_before nor
// code_after is set — which is the majority of findings — but the import
// itself ships the chunk regardless. Wrapping in next/dynamic with
// `ssr: false` defers the chunk until the component is actually mounted,
// making the cost a per-render thing rather than a per-page-load thing.
//
// Next.js 15 forbids `dynamic({ ssr: false })` in Server Components, so the
// wrapper lives in this Client Component file even though the page itself
// is an RSC. The named export shape matches the original import contract so
// page.tsx swaps the import path only.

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
