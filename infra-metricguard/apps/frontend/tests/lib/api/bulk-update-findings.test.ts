import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BulkUpdateFindingsChunkError,
  bulkUpdateFindings,
} from '@/lib/api';
import {
  FINDING_IDS_MUTATE_CHUNK_SIZE,
  WAF_REQUEST_BODY_SAFE_MAX_BYTES,
  jsonBodyByteLength,
} from '@/lib/waf-envelope';

function uuidAt(i: number): string {
  return `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('bulkUpdateFindings WAF envelope conformance', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('chunks a 229-id mutation into <=100-id PATCH bodies below the body envelope', async () => {
    const ids = Array.from({ length: 229 }, (_, i) => uuidAt(i));
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String((init as RequestInit).body));
      return jsonResponse({ updated: body.finding_ids.length });
    });

    const result = await bulkUpdateFindings('mg_lic_test', ids, 'suppressed');

    expect(result.updated).toBe(229);
    expect(result.committedIds).toEqual(ids);
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    for (const [url, init] of fetchSpy.mock.calls) {
      expect(new URL(String(url)).pathname).toBe('/api/v1/findings/bulk');
      expect((init as RequestInit).method).toBe('PATCH');
      const body = JSON.parse(String((init as RequestInit).body)) as { finding_ids: string[] };
      expect(body.finding_ids.length).toBeGreaterThan(0);
      expect(body.finding_ids.length).toBeLessThanOrEqual(FINDING_IDS_MUTATE_CHUNK_SIZE);
      expect(jsonBodyByteLength(body)).toBeLessThan(WAF_REQUEST_BODY_SAFE_MAX_BYTES);
    }
  });

  it('pins the 100-id mutation ceiling below the production-safe body size', () => {
    const body = {
      finding_ids: Array.from({ length: FINDING_IDS_MUTATE_CHUNK_SIZE }, (_, i) => uuidAt(i)),
      status: 'suppressed',
    };

    expect(jsonBodyByteLength(body)).toBeLessThan(WAF_REQUEST_BODY_SAFE_MAX_BYTES);
  });

  it('throws partial-state metadata when a later mutation chunk fails', async () => {
    const ids = Array.from({ length: 229 }, (_, i) => uuidAt(i));
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ updated: 100 }))
      .mockResolvedValueOnce(jsonResponse({ error: 'blocked' }, 403));

    await expect(bulkUpdateFindings('mg_lic_test', ids, 'resolved')).rejects.toMatchObject({
      name: 'BulkUpdateFindingsChunkError',
      updated: 100,
      committedIds: ids.slice(0, 100),
      failedIds: ids.slice(100),
      failedChunkIndex: 1,
    } satisfies Partial<BulkUpdateFindingsChunkError>);
  });
});
