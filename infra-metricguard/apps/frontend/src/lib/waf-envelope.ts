// Production WAF ACL facts, read by the pre-launch coordinator on 2026-07-06:
// metricguard-production-waf custom query-size-guard blocks query strings
// above 2048 bytes, and AWSManagedRulesCommonRuleSet SizeRestrictions_BODY
// blocks request bodies above 8192 bytes. Keep client requests below the
// smaller safe margins here rather than scattering magic numbers.
export const WAF_QUERY_STRING_SAFE_MAX_BYTES = 1900;
export const WAF_REQUEST_BODY_SAFE_MAX_BYTES = 6000;
export const FINDING_IDS_READ_CHUNK_SIZE = 40;
export const FINDING_IDS_MUTATE_CHUNK_SIZE = 100;
export const JIRA_EPIC_FINDING_IDS_MAX_PER_REQUEST = 100;

export const WAF_ENVELOPE_ACL_CITATION =
  "metricguard-production-waf query-size-guard blocks query strings >2048 bytes; AWSManagedRulesCommonRuleSet SizeRestrictions_BODY blocks bodies >8192 bytes.";

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function queryStringByteLength(value: string | URLSearchParams): number {
  const qs = typeof value === "string" ? value.replace(/^\?/, "") : value.toString();
  return utf8ByteLength(qs);
}

export function jsonBodyByteLength(value: unknown): number {
  return utf8ByteLength(JSON.stringify(value));
}

export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}
