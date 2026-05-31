"use client";

import { useReportWebVitals } from 'next/web-vitals';
import { reportWebVital, type RumMetric } from '@/lib/analytics/web-vitals';

export function WebVitalsReporter() {
  useReportWebVitals((metric) => {
    reportWebVital(metric as unknown as RumMetric);
  });
  return null;
}
