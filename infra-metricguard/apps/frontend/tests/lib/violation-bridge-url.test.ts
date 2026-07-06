import { describe, it, expect } from 'vitest';
import { buildViolationBridgeUrl } from '@/lib/policies/violation-bridge-url';
import { WAF_QUERY_STRING_SAFE_MAX_BYTES, queryStringByteLength } from '@/lib/waf-envelope';

describe('buildViolationBridgeUrl', () => {
  it('builds an ID-precise deep link when finding_ids are present', () => {
    const url = buildViolationBridgeUrl({
      repository: 'edge-router',
      violation: { rule: 'fail_on.critical', message: 'x', finding_ids: ['f-1', 'f-2'] },
    });
    expect(url).toBe('/findings?repository=edge-router&finding_ids=f-1%2Cf-2');
  });

  it('degrades to repository-only filter when finding_ids are missing (spec §6.2(c) graceful degradation)', () => {
    const url = buildViolationBridgeUrl({
      repository: 'web-frontend',
      violation: { rule: 'fail_on.high', message: 'x' },
    });
    expect(url).toBe('/findings?repository=web-frontend');
  });

  it('URL-encodes repository names containing slashes and spaces', () => {
    const url = buildViolationBridgeUrl({
      repository: 'metricguard/api gateway',
      violation: { rule: 'r', message: 'x' },
    });
    expect(url).toBe('/findings?repository=metricguard%2Fapi+gateway');
  });

  it('degrades to repository-only when the ID-precise browser URL would exceed the WAF query envelope', () => {
    const url = buildViolationBridgeUrl({
      repository: 'edge-router',
      violation: {
        rule: 'fail_on.critical',
        message: 'x',
        finding_ids: Array.from(
          { length: 100 },
          (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        ),
      },
    });
    expect(url).toBe('/findings?repository=edge-router');
    expect(queryStringByteLength(new URL(`https://metricguard.io${url}`).search)).toBeLessThan(
      WAF_QUERY_STRING_SAFE_MAX_BYTES,
    );
  });
});
