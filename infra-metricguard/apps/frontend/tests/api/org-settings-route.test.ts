import { beforeEach, describe, expect, it, vi } from "vitest";

const { safeAuth, getOrgLicenseKey } = vi.hoisted(() => ({
  safeAuth: vi.fn(),
  getOrgLicenseKey: vi.fn(),
}));

vi.mock("@/lib/auth-helper", () => ({ safeAuth }));
vi.mock("@/lib/api-server", () => ({ getOrgLicenseKey }));

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
vi.stubEnv("MG_INTERNAL_PROVISION_TOKEN", "internal-test-token");

import { GET, PATCH } from "@/app/api/proxy/org/settings/route";

function jsonRequest(body: string): Request {
  return new Request("http://localhost/api/proxy/org/settings", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body,
  });
}

beforeEach(() => {
  safeAuth.mockReset();
  getOrgLicenseKey.mockReset();
  fetchMock.mockReset();
});

describe("/api/proxy/org/settings", () => {
  it("GET forwards with the server-side org license key", async () => {
    getOrgLicenseKey.mockResolvedValue("mg_ent_test_123456789012");
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ scale_profile: {} }), { status: 200 }),
    );

    const res = await GET();

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["X-License-Key"]).toBe("mg_ent_test_123456789012");
    expect(init.cache).toBe("no-store");
  });

  it("PATCH returns 403 before loading a license when caller cannot manage settings", async () => {
    safeAuth.mockResolvedValue({ orgRole: "org:viewer", orgId: "org_x", userId: "user_x" });

    const res = await PATCH(jsonRequest("{}") as never);

    expect(res.status).toBe(403);
    expect(getOrgLicenseKey).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("PATCH rejects malformed JSON before forwarding upstream", async () => {
    safeAuth.mockResolvedValue({ orgRole: "org:admin", orgId: "org_x", userId: "user_x" });
    getOrgLicenseKey.mockResolvedValue("mg_ent_test_123456789012");

    const res = await PATCH(jsonRequest("{") as never);

    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("PATCH forwards admin profile updates with license, proxy token, and actor", async () => {
    safeAuth.mockResolvedValue({ orgRole: "org:admin", orgId: "org_x", userId: "user_admin" });
    getOrgLicenseKey.mockResolvedValue("mg_ent_test_123456789012");
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ scale_profile: { registered_users: 250000 } }), { status: 200 }),
    );

    const body = JSON.stringify({ scale_profile: { registered_users: 250000 } });
    const res = await PATCH(jsonRequest(body) as never);

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe("PATCH");
    expect(init.headers["X-License-Key"]).toBe("mg_ent_test_123456789012");
    expect(init.headers["X-Internal-Provision-Token"]).toBe("internal-test-token");
    expect(init.headers["X-MG-Actor-User-ID"]).toBe("user_admin");
    expect(init.body).toBe(body);
    expect(init.cache).toBe("no-store");
  });
});
