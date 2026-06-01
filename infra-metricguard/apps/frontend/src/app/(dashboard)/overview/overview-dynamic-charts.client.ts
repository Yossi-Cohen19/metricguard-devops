'use client';

// Client-only dynamic chart islands used by overview/page.tsx.
// Next.js 15 disallows `dynamic({ ssr: false })` in Server Components,
// so the four chart-island wrappers live in this Client Component file
// while the page itself stays an RSC for streaming + caching.

import dynamic from 'next/dynamic';

export const FinopsDebtTimeline = dynamic(
  () => import('@/components/charts/finops-debt-timeline.client').then((m) => m.FinopsDebtTimeline),
  { ssr: false, loading: () => null },
);

export const SeverityDonut = dynamic(
  () => import('@/components/charts/severity-donut.client').then((m) => m.SeverityDonut),
  { ssr: false, loading: () => null },
);

export const FindingsTrend = dynamic(
  () => import('@/components/charts/findings-trend.client').then((m) => m.FindingsTrend),
  { ssr: false, loading: () => null },
);

export const ActivityFeed = dynamic(
  () => import('@/components/live/activity-feed.client').then((m) => m.ActivityFeed),
  { ssr: false, loading: () => null },
);
