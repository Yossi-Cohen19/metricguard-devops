// Plan 4 Phase 2 Task 8.7 — fetchOwnerTrend() client helper.
//
// Mirrors fetchByOwner() pattern but hits the new
// GET /api/v1/findings/by-owner/trend?weeks=N&owners=team-x,team-y
// endpoint and returns the typed `{series: [...]}` envelope so the
// PodiumSparkline strip on /teams can render a 4-week trend line per rank.
//
// Pins:
//   1. URL shape — path is /api/v1/findings/by-owner/trend with weeks and
//      owners query params, X-License-Key header along (apiCall contract).
//   2. JSON parse — returns the full {series: [...]} envelope verbatim.
//   3. owners-omit — when owners array is empty/undefined the URL omits
//      the `owners=` param entirely (Go handler returns all org owners).
//   4. 4xx surface — 400 errors surface the server's `error` string.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchOwnerTrend, type OwnerTrendResponse } from '@/lib/api';

const sampleTrend: OwnerTrendResponse = {
  series: [
    {
      owner: 'team-payments',
      points: [
        { week_start: '2026-05-04', cost: 3200, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
        { week_start: '2026-05-11', cost: 2800, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
        { week_start: '2026-05-18', cost: 4100, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
        { week_start: '2026-05-25', cost: 5200, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
      ],
    },
  ],
};

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
}

describe('fetchOwnerTrend', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('issues GET /api/v1/findings/by-owner/trend?weeks=4&owners=team-x,team-y with X-License-Key', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse(sampleTrend));

    await fetchOwnerTrend('mg_lic_test', { weeks: 4, owners: ['team-x', 'team-y'] });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    const s = String(url);
    expect(s).toContain('/api/v1/findings/by-owner/trend');
    expect(s).toContain('weeks=4');
    expect(s).toContain('owners=');
    // Owners are joined comma-separated then URL-encoded; the comma encodes to %2C.
    expect(s).toMatch(/owners=team-x(?:,|%2C)team-y/);
    const headers = (init as RequestInit | undefined)?.headers as Record<string, string> | undefined;
    expect(headers?.['X-License-Key']).toBe('mg_lic_test');
  });

  it('omits the owners= query param when owners array is empty', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse({ series: [] }));

    await fetchOwnerTrend('mg_lic_test', { weeks: 4 });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url] = fetchSpy.mock.calls[0];
    const s = String(url);
    expect(s).toContain('weeks=4');
    expect(s).not.toContain('owners=');
  });

  it('returns the parsed envelope verbatim (series with points)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(sampleTrend));

    const got = await fetchOwnerTrend('mg_lic_test', { weeks: 4, owners: ['team-payments'] });
    expect(got).toEqual(sampleTrend);
    expect(got.series).toHaveLength(1);
    expect(got.series[0].points).toHaveLength(4);
    expect(got.series[0].points[3].cost).toBe(5200);
  });

  it('throws when the API returns 400 with an error envelope', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ error: 'invalid weeks: must be 1..26' }, { status: 400 }),
    );

    await expect(
      fetchOwnerTrend('mg_lic_test', { weeks: 99 }),
    ).rejects.toThrow('invalid weeks: must be 1..26');
  });
});
