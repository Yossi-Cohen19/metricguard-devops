import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

const apiMocks = vi.hoisted(() => ({
  fetchFindingsList: vi.fn(),
  fetchOrgSettings: vi.fn(),
  fetchRecentReports: vi.fn(),
}));
const licenseMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth-helper", () => ({
  safeAuth: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/api-server", () => ({
  getOrgLicenseKey: licenseMock,
}));
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return { ...actual, ...apiMocks };
});

import FindingsPage from "@/app/(dashboard)/findings/page";
import { ApiResponseError } from "@/lib/api";

beforeEach(() => {
  vi.clearAllMocks();
  licenseMock.mockResolvedValue("mg_test_key");
  apiMocks.fetchFindingsList.mockResolvedValue([]);
  apiMocks.fetchOrgSettings.mockResolvedValue({});
  apiMocks.fetchRecentReports.mockResolvedValue([]);
});

describe("Findings report receipt page states", () => {
  it("keeps missing local license state distinct", async () => {
    licenseMock.mockResolvedValue(null);
    render(await FindingsPage({ searchParams: Promise.resolve({}) }) as React.ReactElement);
    expect(screen.getByRole("heading", { name: "License key not ready yet" })).toBeInTheDocument();
  });

  it("renders a specific authorization recovery path", async () => {
    apiMocks.fetchRecentReports.mockRejectedValue(
      new ApiResponseError("/api/v1/findings/recent-reports", 401, "unauthorized"),
    );
    render(await FindingsPage({ searchParams: Promise.resolve({}) }) as React.ReactElement);
    expect(screen.getByRole("heading", { name: "License access needs attention" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "support@metricguard.io" })).toHaveAttribute(
      "href",
      "mailto:support@metricguard.io",
    );
  });

  it("keeps an unavailable API distinct from an empty organization", async () => {
    apiMocks.fetchRecentReports.mockRejectedValue(
      new ApiResponseError("/api/v1/findings/recent-reports", 503, "unavailable"),
    );
    render(await FindingsPage({ searchParams: Promise.resolve({}) }) as React.ReactElement);
    expect(screen.getByRole("heading", { name: "Findings temporarily unavailable" })).toBeInTheDocument();
    expect(screen.queryByText("No scans have been uploaded yet.")).not.toBeInTheDocument();
  });

  it("renders a clean stored report instead of first-scan onboarding", async () => {
    apiMocks.fetchRecentReports.mockResolvedValue([{
      id: "report-clean",
      repository: "acme/widgets",
      received_at: "2026-07-14T09:30:00Z",
      finding_count: 0,
      parse_state: "clean",
    }]);
    render(await FindingsPage({ searchParams: Promise.resolve({}) }) as React.ReactElement);
    expect(screen.getByText("Upload complete")).toBeInTheDocument();
    expect(screen.queryByText(/Run one scan to populate/i)).not.toBeInTheDocument();
  });
});
