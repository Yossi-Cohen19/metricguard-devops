import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchFindingsList, type FindingSummary } from '@/lib/api';

function uuidAt(i: number): string {
  return `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
}

function finding(id: string): FindingSummary {
  return {
    id,
    rule_id: 'MG-GO-001',
    severity: 'high',
    message: 'test finding',
    repository: 'repo',
    file_path: 'main.go',
    confidence: 0.9,
    estimated_monthly_cost: 100,
    status: 'open',
    owner: 'team',
    fingerprint: `fp-${id}`,
    category: 'cardinality',
    created_at: '2026-07-06T00:00:00Z',
  };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('fetchFindingsList finding_ids request shape', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([229, 1000])(
    'keeps %i selected finding IDs below the WAF-safe GET query length',
    async (count) => {
      const ids = Array.from({ length: count }, (_, i) => uuidAt(i));
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = new URL(String(input));
        const chunkIds = url.searchParams.get('finding_ids')?.split(',').filter(Boolean) ?? [];
        return jsonResponse({
          findings: chunkIds.map(finding),
          total: chunkIds.length,
          limit: 1000,
          offset: 0,
        });
      });

      const got = await fetchFindingsList('mg_lic_test', {
        status: 'open',
        sort: 'cost',
        allPages: true,
        finding_ids: ids,
      });

      expect(got.map((row) => row.id).sort()).toEqual([...ids].sort());
      expect(fetchSpy).toHaveBeenCalledTimes(Math.ceil(count / 100));
      for (const [url, init] of fetchSpy.mock.calls) {
        const parsed = new URL(String(url));
        expect(parsed.pathname).toBe('/api/v1/findings');
        expect(parsed.search.length).toBeLessThanOrEqual(4096);
        const idsInRequest = parsed.searchParams.get('finding_ids')?.split(',') ?? [];
        expect(idsInRequest.length).toBeGreaterThan(0);
        expect(idsInRequest.length).toBeLessThanOrEqual(100);
        const headers = (init as RequestInit | undefined)?.headers as Record<string, string> | undefined;
        expect(headers?.['X-License-Key']).toBe('mg_lic_test');
      }
    },
  );
});
