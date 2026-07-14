import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiResponseError, fetchRecentReports } from "@/lib/api";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchRecentReports", () => {
  it("returns the bounded customer-safe report summary envelope", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      reports: [{
        id: "report-1",
        repository: "acme/widgets",
        received_at: "2026-07-14T09:30:00Z",
        finding_count: 0,
        parse_state: "clean",
      }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const reports = await fetchRecentReports("mg_test_license");
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ parse_state: "clean", finding_count: 0 });
    const [, init] = fetchMock.mock.calls[0];
    expect((init?.headers as Record<string, string>)["X-License-Key"]).toBe("mg_test_license");
  });

  it("preserves authorization status for the Findings page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ error: "invalid license" }),
      { status: 401, headers: { "Content-Type": "application/json" } },
    )));

    await expect(fetchRecentReports("mg_invalid")).rejects.toMatchObject<ApiResponseError>({
      name: "ApiResponseError",
      status: 401,
      path: "/api/v1/findings/recent-reports",
    });
  });

  it("normalizes an invalid success envelope to an empty report list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ reports: null }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )));
    await expect(fetchRecentReports("mg_test_license")).resolves.toEqual([]);
  });
});
