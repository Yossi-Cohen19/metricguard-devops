// Plan 4 Phase 2 Task 8.9 — fetchByOwnerResolved() client helper.
//
// Mirrors fetchOwnerTrend() pattern but hits the new
// GET /api/v1/findings/by-owner/resolved endpoint, returning a typed
// `ResolvedTeam[]` array that drives the /teams WallOfFame card.
//
// Pins:
//   1. URL shape — path is /api/v1/findings/by-owner/resolved with
//      X-License-Key header (apiCall contract).
//   2. JSON parse — returns the parsed array verbatim.
//   3. 4xx surface — non-2xx responses throw, carrying the server's
//      `error` string when present.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchByOwnerResolved } from '@/lib/api';
import type { ResolvedTeam } from '@/lib/teams/resolved';

const sampleResolved: ResolvedTeam = {
  name: 'team-payments',
  display_name: 'Payments',
  resolved_cost_per_month: 4200,
  cost_withheld_count: 0,
  cost_unknown_count: 0,
  findings_closed: 3,
  median_days_to_fix: 2.5,
};

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
}

describe('fetchByOwnerResolved', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('issues GET /api/v1/findings/by-owner/resolved with X-License-Key', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse([sampleResolved]));

    await fetchByOwnerResolved('mg_lic_test');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/v1/findings/by-owner/resolved');
    const headers = (init as RequestInit | undefined)?.headers as Record<string, string> | undefined;
    expect(headers?.['X-License-Key']).toBe('mg_lic_test');
  });

  it('returns the parsed JSON array verbatim', async () => {
    const teams: ResolvedTeam[] = [
      sampleResolved,
      { ...sampleResolved, name: 'team-orders', display_name: 'Orders', resolved_cost_per_month: 800 },
    ];
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(teams));

    const got = await fetchByOwnerResolved('mg_lic_test');
    expect(got).toEqual(teams);
    expect(got).toHaveLength(2);
    expect(got[0].resolved_cost_per_month).toBe(4200);
    expect(got[1].name).toBe('team-orders');
  });

  it('returns an empty array when the server has no resolved findings', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse([]));
    const got = await fetchByOwnerResolved('mg_lic_test');
    expect(got).toEqual([]);
  });

  it('throws when the API returns 500 with an error envelope', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ error: 'query failed' }, { status: 500 }),
    );

    await expect(fetchByOwnerResolved('mg_lic_test')).rejects.toThrow('query failed');
  });
});
