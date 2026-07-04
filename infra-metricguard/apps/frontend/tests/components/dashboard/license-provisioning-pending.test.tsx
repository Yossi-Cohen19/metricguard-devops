import { act, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
const router = { refresh };

vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

import { LicenseProvisioningPending } from "@/components/dashboard/license-provisioning-pending.client";

describe("<LicenseProvisioningPending />", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    refresh.mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("triggers bounded self-provision retries and route refreshes", async () => {
    render(<LicenseProvisioningPending />);

    expect(screen.getByText("Workspace is being provisioned")).toBeInTheDocument();

    await act(async () => {
      await vi.runAllTimersAsync();
    });

    expect(global.fetch).toHaveBeenCalledTimes(4);
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/proxy/provision",
      expect.objectContaining({ method: "POST", signal: expect.any(AbortSignal) }),
    );
    expect(refresh).toHaveBeenCalledTimes(4);
    expect(screen.getByRole("status")).toHaveTextContent("Automatic checks finished");
  });
});
