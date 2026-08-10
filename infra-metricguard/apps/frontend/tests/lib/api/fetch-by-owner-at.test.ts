// Plan 4 Phase 2 Task 8.5 — period-aware fetchByOwnerAt() client helper.
//
// Mirrors fetchByOwner() but adds the ?at=<ISO> query param so /teams can
// snapshot the previous-period leaderboard for week-over-week DeltaChips.
//
// Three pins:
//   1. URL shape — path is /api/v1/findings/by-owner?at=<encodeURIComponent(iso)>
//      and the X-License-Key header rides along (apiCall contract).
//   2. JSON parse passthrough — the array returned by the API surfaces verbatim.
//   3. 4xx surface — non-2xx responses throw, carrying the server's `error`
//      string when present.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchByOwner, fetchByOwnerAt, type TeamSummary } from '@/lib/api';

const sampleTeam: TeamSummary = {
  name: 'team-payments',
  display_name: 'Payments',
  total_findings: 3,
  critical_count: 0,
  high_count: 1,
  estimated_cost: 1200,
  cost_withheld_count: 0,
  cost_unknown_count: 0,
  top_repository: 'acme/payments',
};

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
}

describe('fetchByOwnerAt', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('issues GET /api/v1/findings/by-owner?at=<encoded ISO> with X-License-Key', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse([sampleTeam]));

    // ISO with characters URL-encoding has to touch (colons + the Z suffix).
    const at = '2026-04-30T00:00:00Z';
    await fetchByOwnerAt('mg_lic_test', at);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/v1/findings/by-owner?at=');
    // encodeURIComponent turns ':' into %3A — verifying both directions.
    expect(String(url)).toContain(encodeURIComponent(at));
    const headers = (init as RequestInit | undefined)?.headers as Record<string, string> | undefined;
    expect(headers?.['X-License-Key']).toBe('mg_lic_test');
  });

  it('returns the parsed JSON array verbatim', async () => {
    const teams: TeamSummary[] = [sampleTeam, { ...sampleTeam, name: 'team-orders', display_name: 'Orders' }];
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(teams));

    const got = await fetchByOwnerAt('mg_lic_test', '2026-04-30T00:00:00Z');
    expect(got).toEqual(teams);
  });

  it('throws when the API returns 400 with an error envelope', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ error: 'invalid at: must be RFC3339' }, { status: 400 }),
    );

    await expect(
      fetchByOwnerAt('mg_lic_test', 'garbage'),
    ).rejects.toThrow('invalid at: must be RFC3339');
  });
});

describe('fetchByOwner monetary marker passthrough', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns current TeamSummary marker fields verbatim', async () => {
    const payload = [{ ...sampleTeam, cost_withheld_count: 1, cost_unknown_count: 2 }];
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(payload));
    await expect(fetchByOwner('mg_lic_test')).resolves.toEqual(payload);
  });
});
