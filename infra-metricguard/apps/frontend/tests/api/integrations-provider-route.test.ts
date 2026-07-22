import { describe, it, expect, vi, beforeEach } from "vitest";

const { safeAuth, getOrgLicenseKey } = vi.hoisted(() => ({
  safeAuth: vi.fn(),
  getOrgLicenseKey: vi.fn(),
}));

vi.mock("@/lib/auth-helper", () => ({ safeAuth }));
vi.mock("@/lib/api-server", () => ({ getOrgLicenseKey }));

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
vi.stubEnv("MG_INTERNAL_PROVISION_TOKEN", "internal-test-token");

import { PUT } from "@/app/api/proxy/integrations/[provider]/route";

const ctx = { params: Promise.resolve({ provider: "prometheus" }) };

function jsonRequest(body: string): Request {
  return new Request("http://localhost/api/proxy/integrations/prometheus", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body,
  });
}

beforeEach(() => {
  safeAuth.mockReset();
  getOrgLicenseKey.mockReset();
  fetchMock.mockReset();
});

describe("PUT /api/proxy/integrations/{provider}", () => {
  it("returns 403 before attaching a license key when caller is not an admin", async () => {
    safeAuth.mockResolvedValue({ orgRole: "org:viewer", orgId: "org_x" });

    const res = await PUT(jsonRequest("{}") as never, ctx);

    expect(res.status).toBe(403);
    expect(getOrgLicenseKey).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 401 when an admin org has no server-side license key", async () => {
    safeAuth.mockResolvedValue({ orgRole: "org:admin", orgId: "org_x" });
    getOrgLicenseKey.mockResolvedValue(null);

    const res = await PUT(jsonRequest("{}") as never, ctx);

    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON before forwarding upstream", async () => {
    safeAuth.mockResolvedValue({ orgRole: "org:admin", orgId: "org_x" });
    getOrgLicenseKey.mockResolvedValue("mg_ent_test_123456789012");

    const res = await PUT(jsonRequest("{") as never, ctx);

    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects oversized bodies by content-length before reading the stream", async () => {
    safeAuth.mockResolvedValue({ orgRole: "org:admin", orgId: "org_x" });
    getOrgLicenseKey.mockResolvedValue("mg_ent_test_123456789012");
    const request = {
      headers: new Headers({ "content-length": String(16 * 1024 + 1) }),
      text: vi.fn(),
    };

    const res = await PUT(request as never, ctx);

    expect(res.status).toBe(413);
    expect(request.text).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // SEC-014 audit lane: apps/api/.../integrations.go:698-706 documents that
  // "the dashboard proxy forwards the Clerk user id as X-MG-Actor-User-ID"
  // and falls back to "dashboard" when it is absent. Without the header every
  // production integration audit row records actor="dashboard" instead of the
  // Clerk user who made the change. Mirrors proxy/org/settings/route.ts:90.
  it("forwards the Clerk user id as X-MG-Actor-User-ID so audit rows name the actor", async () => {
    safeAuth.mockResolvedValue({ orgRole: "org:admin", orgId: "org_x", userId: "user_admin" });
    getOrgLicenseKey.mockResolvedValue("mg_ent_test_123456789012");
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ provider: "prometheus", enabled: true }), { status: 200 }),
    );

    const res = await PUT(jsonRequest(JSON.stringify({ enabled: true })) as never, ctx);

    expect(res.status).toBe(200);
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["X-MG-Actor-User-ID"]).toBe("user_admin");
  });

  it("omits X-MG-Actor-User-ID entirely when no Clerk user id is resolved", async () => {
    safeAuth.mockResolvedValue({ orgRole: "org:admin", orgId: "org_x", userId: null });
    getOrgLicenseKey.mockResolvedValue("mg_ent_test_123456789012");
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await PUT(jsonRequest(JSON.stringify({ enabled: true })) as never, ctx);

    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers).not.toHaveProperty("X-MG-Actor-User-ID");
  });

  it("forwards admin JSON with the org license key", async () => {
    safeAuth.mockResolvedValue({ orgRole: "org:admin", orgId: "org_x" });
    getOrgLicenseKey.mockResolvedValue("mg_ent_test_123456789012");
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ provider: "prometheus", enabled: true }), { status: 200 }),
    );

    const body = JSON.stringify({ enabled: true, prometheus_url: "https://prom.example" });
    const res = await PUT(jsonRequest(body) as never, ctx);

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe("PUT");
    expect(init.headers["X-License-Key"]).toBe("mg_ent_test_123456789012");
    expect(init.headers["X-Internal-Provision-Token"]).toBe("internal-test-token");
    expect(init.body).toBe(body);
    expect(init.cache).toBe("no-store");
  });
});
