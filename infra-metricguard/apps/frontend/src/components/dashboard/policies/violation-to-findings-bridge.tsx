// Plan 2 Inc 4 Task 4.6 — ViolationToFindingsBridge.
//
// React Server Component that turns a PolicyViolation row into a deep link
// into /findings, filtered to exactly the contributing finding IDs when the
// API surfaced them (Spec 2 §6.2(c)). When finding_ids are absent — older
// API builds or coarse rules that don't track per-finding contribution — the
// link degrades to the repo-only filter and the label switches to
// "View related findings →" so the operator knows they're getting a wider
// net than the bridge was designed for.
//
// URL construction is delegated to buildViolationBridgeUrl (Task 4.3) so the
// degradation rule lives in one tested place.

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { PolicyViolation } from '@/lib/policies/types';
import {
  buildViolationBridgeUrl,
  violationBridgeIncludesFindingIds,
} from '@/lib/policies/violation-bridge-url';

interface Props {
  repository: string;
  violation: PolicyViolation;
}

export function ViolationToFindingsBridge({ repository, violation }: Props) {
  const href = buildViolationBridgeUrl({ repository, violation });
  const hasIds = violationBridgeIncludesFindingIds({ repository, violation });
  const label = hasIds
    ? `View ${violation.finding_ids!.length} findings`
    : 'View related findings';
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--mg-info)] hover:underline"
    >
      {label}
      <ArrowRight aria-hidden="true" className="h-3 w-3" />
    </Link>
  );
}
