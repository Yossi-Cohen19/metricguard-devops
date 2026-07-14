import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => "/findings",
  useSearchParams: () => new URLSearchParams(),
}));

import FindingsPage from "@/app/(dashboard)/findings/page";
import { ApiResponseError } from "@/lib/api";

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
});

const finding = {
  id: "finding-1",
  rule_id: "MG-GO-001",
  severity: "high",
  message: "unbounded label",
  repository: "acme/widgets",
  file_path: "metrics.go",
  confidence: 0.9,
  estimated_monthly_cost: 400,
  estimated_fix_minutes: 15,
  status: "open",
  owner: "platform",
  fingerprint: "fp-1",
  category: "TRUE_DANGER",
  created_at: "2026-07-14T09:30:00Z",
};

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
    apiMocks.fetchFindingsList.mockRejectedValue(
      new ApiResponseError("/api/v1/findings", 401, "unauthorized"),
    );
    render(await FindingsPage({ searchParams: Promise.resolve({}) }) as React.ReactElement);
    expect(screen.getByRole("heading", { name: "License access needs attention" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "support@metricguard.io" })).toHaveAttribute(
      "href",
      "mailto:support@metricguard.io",
    );
  });

  it("keeps a primary Findings API failure distinct from an empty organization", async () => {
    apiMocks.fetchFindingsList.mockRejectedValue(
      new ApiResponseError("/api/v1/findings", 503, "unavailable"),
    );
    render(await FindingsPage({ searchParams: Promise.resolve({}) }) as React.ReactElement);
    expect(screen.getByRole("heading", { name: "Findings temporarily unavailable" })).toBeInTheDocument();
    expect(screen.queryByText("No scans have been uploaded yet.")).not.toBeInTheDocument();
  });

  it.each([401, 503])(
    "keeps loaded findings visible when recent uploads return %i",
    async (status) => {
      apiMocks.fetchFindingsList.mockResolvedValue([finding]);
      apiMocks.fetchRecentReports.mockRejectedValue(
        new ApiResponseError("/api/v1/findings/recent-reports", status, "unavailable"),
      );
      render(await FindingsPage({ searchParams: Promise.resolve({}) }) as React.ReactElement);
      expect(screen.getByText(/1 open/)).toBeInTheDocument();
      expect(screen.getByTestId("recent-uploads-unavailable")).toHaveTextContent(
        "Recent uploads are temporarily unavailable.",
      );
      expect(screen.queryByText("License access needs attention")).not.toBeInTheDocument();
      expect(screen.queryByText("Findings temporarily unavailable")).not.toBeInTheDocument();
    },
  );

  it("does not claim no uploads when findings are empty and recent uploads fail", async () => {
    apiMocks.fetchRecentReports.mockRejectedValue(
      new ApiResponseError("/api/v1/findings/recent-reports", 503, "unavailable"),
    );
    render(await FindingsPage({ searchParams: Promise.resolve({}) }) as React.ReactElement);
    expect(screen.getByTestId("recent-uploads-unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No scans have been uploaded yet.")).not.toBeInTheDocument();
    expect(screen.queryByText(/Run one scan to populate/i)).not.toBeInTheDocument();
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
