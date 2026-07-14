import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { LcflProvidersSection } from "@/components/dashboard/lcfl-providers-section";

const toastSuccess = vi.fn();
const toastError = vi.fn();

vi.mock("sonner", () => ({
  toast: {
    success: (msg: string) => toastSuccess(msg),
    error: (msg: string) => toastError(msg),
  },
}));

function lcflFetchMock() {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/proxy/integrations") {
      return new Response(
        JSON.stringify([
          { provider: "prometheus", enabled: false },
          { provider: "datadog", enabled: false },
          { provider: "cloudwatch", enabled: false },
          { provider: "gcp", enabled: false },
          { provider: "azure", enabled: false },
          { provider: "mimir", enabled: false },
          { provider: "tempo", enabled: false },
          { provider: "signoz", enabled: false },
          { provider: "otel", enabled: false },
        ]),
        { status: 200 },
      );
    }
    if (url === "/api/proxy/integrations/mimir" && init?.method === "PUT") {
      return new Response(
        JSON.stringify({
          provider: "mimir",
          enabled: true,
          mimir_url: "https://mimir.example.com",
          mimir_token_mask: "mimi…oken",
        }),
        { status: 200 },
      );
    }
    if (url === "/api/proxy/integrations/otel" && init?.method === "PUT") {
      return new Response(
        JSON.stringify({
          provider: "otel",
          enabled: true,
          otel_backend: "mimir",
          mimir_url: "https://mimir.example.com",
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ error: "unexpected fetch" }), { status: 500 });
  });
}

beforeEach(() => {
  toastSuccess.mockReset();
  toastError.mockReset();
  vi.stubGlobal("fetch", lcflFetchMock());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("<LcflProvidersSection /> OTel backend group", () => {
  it("renders one grouped OTel row that expands to Mimir, Tempo, and SigNoz forms", async () => {
    render(<LcflProvidersSection isAdmin />);

    const groupTitle = await screen.findByText(
      "Grafana Stack & OTel backends: Mimir, Tempo, and SigNoz",
    );
    expect(screen.queryByText("Grafana Mimir URL")).not.toBeInTheDocument();

    const groupRow = groupTitle.closest("div.rounded-lg");
    expect(groupRow).not.toBeNull();
    fireEvent.click(within(groupRow as HTMLElement).getByRole("button", { name: "Configure" }));

    expect(screen.getByText("Grafana Mimir URL")).toBeInTheDocument();
    expect(screen.getByText("Grafana Tempo URL")).toBeInTheDocument();
    expect(screen.getByText("SigNoz URL")).toBeInTheDocument();
    expect(screen.getByText("Enable Tempo span-attribute cardinality queries")).toBeInTheDocument();
  });

  it("saves Mimir through the existing admin proxy path", async () => {
    render(<LcflProvidersSection isAdmin />);

    const groupTitle = await screen.findByText(
      "Grafana Stack & OTel backends: Mimir, Tempo, and SigNoz",
    );
    const groupRow = groupTitle.closest("div.rounded-lg") as HTMLElement;
    fireEvent.click(within(groupRow).getByRole("button", { name: "Configure" }));

    fireEvent.change(screen.getByPlaceholderText("https://mimir.example.com"), {
      target: { value: "https://mimir.example.com" },
    });
    fireEvent.change(screen.getAllByText("Bearer token (optional)")[0].parentElement!.nextElementSibling!, {
      target: { value: "mimir-token" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: /Save & enable/i })[0]);

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Grafana Mimir enabled"));
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const put = fetchMock.mock.calls.find(([url]) => url === "/api/proxy/integrations/mimir");
    expect(put).toBeDefined();
    expect(JSON.parse(put![1].body as string)).toEqual({
      enabled: true,
      mimir_url: "https://mimir.example.com",
      mimir_token: "mimir-token",
    });
  });

  it("saves the OpenTelemetry router with a selected backend", async () => {
    render(<LcflProvidersSection isAdmin />);

    const routerTitle = await screen.findByText("OpenTelemetry router");
    const routerRow = routerTitle.closest("div.rounded-lg") as HTMLElement;
    fireEvent.click(within(routerRow).getByRole("button", { name: "Edit" }));

    fireEvent.change(screen.getByDisplayValue("Prometheus"), {
      target: { value: "mimir" },
    });
    fireEvent.change(screen.getByPlaceholderText("https://mimir.example.com"), {
      target: { value: "https://mimir.example.com" },
    });
    fireEvent.click(within(routerRow).getByRole("button", { name: /Save & enable/i }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("OpenTelemetry router enabled"));
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const put = fetchMock.mock.calls.find(([url]) => url === "/api/proxy/integrations/otel");
    expect(put).toBeDefined();
    expect(JSON.parse(put![1].body as string)).toEqual({
      enabled: true,
      otel_backend: "mimir",
      mimir_url: "https://mimir.example.com",
    });
  });

  it("keeps configure controls admin-only", async () => {
    render(<LcflProvidersSection isAdmin={false} />);

    await screen.findByText("Grafana Stack & OTel backends: Mimir, Tempo, and SigNoz");
    expect(screen.queryByRole("button", { name: "Configure" })).not.toBeInTheDocument();
    expect(screen.getByText(/Only organization admins can configure LCFL providers/)).toBeInTheDocument();
  });

  it("explains dashboard routing, current request shapes, and the Tempo prerequisites", async () => {
    render(<LcflProvidersSection isAdmin />);

    expect(await screen.findByText(/Local environment variables take precedence as a complete provider tuple/)).toBeInTheDocument();
    expect(screen.getByText(/all-tags and counts distinct values/)).toBeInTheDocument();

    const routerTitle = screen.getByText("OpenTelemetry router");
    const routerRow = routerTitle.closest("div.rounded-lg") as HTMLElement;
    fireEvent.click(within(routerRow).getByRole("button", { name: "Edit" }));
    expect(within(routerRow).getByText(/Dashboard-managed scans receive the selected route/)).toBeInTheDocument();

    const groupTitle = screen.getByText(
      "Grafana Stack & OTel backends: Mimir, Tempo, and SigNoz",
    );
    const groupRow = groupTitle.closest("div.rounded-lg") as HTMLElement;
    fireEvent.click(within(groupRow).getByRole("button", { name: "Configure" }));
    expect(screen.getByText(/PromQL scalar request and the SIGNOZ-API-KEY header/)).toBeInTheDocument();
    expect(screen.getAllByText(/metrics-generator with local-blocks/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/backend window covers the LCFL lookback/).length).toBeGreaterThan(0);
  });
});
