import type { PolicyViolation } from './types';
import { WAF_QUERY_STRING_SAFE_MAX_BYTES, queryStringByteLength } from '@/lib/waf-envelope';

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
  const qs = buildViolationBridgeSearchParams(args);
  return `/findings?${qs.toString()}`;
}

export function violationBridgeIncludesFindingIds(args: BuildViolationBridgeUrlArgs): boolean {
  const ids = args.violation.finding_ids ?? [];
  if (ids.length === 0) return false;
  const qs = new URLSearchParams();
  qs.set('repository', args.repository);
  qs.set('finding_ids', ids.join(','));
  return queryStringByteLength(qs) <= WAF_QUERY_STRING_SAFE_MAX_BYTES;
}

function buildViolationBridgeSearchParams(args: BuildViolationBridgeUrlArgs): URLSearchParams {
  const qs = new URLSearchParams();
  const ids = args.violation.finding_ids ?? [];
  qs.set('repository', args.repository);
  if (violationBridgeIncludesFindingIds(args)) {
    qs.set('finding_ids', ids.join(','));
  }
  return qs;
}
