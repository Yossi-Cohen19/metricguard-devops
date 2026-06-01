import type { PolicyViolation } from './types';

export interface BuildViolationBridgeUrlArgs {
  repository: string;
  violation: PolicyViolation;
}

/**
 * Deep-link a violation row to the /findings list with the contributing
 * finding IDs pre-filtered. Spec 2 §6.2(c): when finding_ids are missing,
 * degrade to a generic ?repository= filter (still net-positive over today's
 * zero-bridge state).
 */
export function buildViolationBridgeUrl(args: BuildViolationBridgeUrlArgs): string {
  const qs = new URLSearchParams();
  qs.set('repository', args.repository);
  if (args.violation.finding_ids && args.violation.finding_ids.length > 0) {
    qs.set('finding_ids', args.violation.finding_ids.join(','));
  }
  return `/findings?${qs.toString()}`;
}
