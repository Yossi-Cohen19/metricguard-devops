// Audit batch rank=29 — withServerAction unit tests.
//
// Asserts the structured-log shape, that fetch-throw messages do NOT
// reach the returned error envelope, and that successful fns pass through.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  safeAuth: vi.fn(async () => ({
    orgId: "org_abc",
    userId: "user_xyz",
    orgRole: "viewer",
  })),
}));

vi.mock("@/lib/auth-helper", () => ({
  safeAuth: mocks.safeAuth,
}));

let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  mocks.safeAuth.mockReset();
  mocks.safeAuth.mockResolvedValue({
    orgId: "org_abc",
    userId: "user_xyz",
    orgRole: "viewer",
  });
  consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  consoleErrorSpy.mockRestore();
});

async function freshModule() {
  vi.resetModules();
  return await import("@/lib/server-action-wrapper");
}

describe("withServerAction", () => {
  it("passes the auth-resolved context to the wrapped fn and returns its value", async () => {
    const { withServerAction } = await freshModule();
    const out = await withServerAction(
      "bulkUpdateFindingsAction",
      { idsCount: 3 },
      async (ctx) => {
        expect(ctx).toEqual({
          action: "bulkUpdateFindingsAction",
          orgId: "org_abc",
          userId: "user_xyz",
          ids_count: 3,
        });
        return { success: true as const, updated: 3 };
      },
    );
    expect(out).toEqual({ success: true, updated: 3 });
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it("on throw — returns the generic envelope and logs one structured JSON line", async () => {
    const { withServerAction, isServerActionError } = await freshModule();
    const out = await withServerAction(
      "bulkUpdateFindingsAction",
      { idsCount: 5 },
      async () => {
        throw new Error("getaddrinfo ENOTFOUND api.metricguard.io");
      },
    );

    expect(isServerActionError(out)).toBe(true);
    if (isServerActionError(out)) {
      expect(out.__serverActionError).toBe(
        "Action failed. Please retry — if the issue persists, contact support.",
      );
      expect(out.__serverActionError).not.toMatch(/ENOTFOUND/);
      expect(out.__serverActionError).not.toMatch(/api\.metricguard\.io/);
    }

    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    const line = consoleErrorSpy.mock.calls[0][0];
    expect(typeof line).toBe("string");
    const parsed = JSON.parse(line as string);
    expect(parsed).toMatchObject({
      msg: "server_action_error",
      status: "error",
      action: "bulkUpdateFindingsAction",
      orgId: "org_abc",
      userId: "user_xyz",
      ids_count: 5,
      err_message: "getaddrinfo ENOTFOUND api.metricguard.io",
      err_name: "Error",
    });
    expect(parsed.ts).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("on auth resolve failure — still logs + returns generic error", async () => {
    mocks.safeAuth.mockRejectedValueOnce(new Error("clerk_unconfigured"));
    const { withServerAction, isServerActionError } = await freshModule();
    const inner = vi.fn();
    const out = await withServerAction("someAction", {}, inner);

    expect(inner).not.toHaveBeenCalled();
    expect(isServerActionError(out)).toBe(true);
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    const line = consoleErrorSpy.mock.calls[0][0];
    const parsed = JSON.parse(line as string);
    expect(parsed.action).toBe("someAction");
    expect(parsed.orgId).toBeNull();
    expect(parsed.userId).toBeNull();
    expect(parsed.err_message).toBe("clerk_unconfigured");
  });
});
