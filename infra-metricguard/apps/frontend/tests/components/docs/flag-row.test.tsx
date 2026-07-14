import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { FlagRow } from "@/components/docs/flag-row";
import { SCAN_FLAG_GROUPS, ENV_VARS } from "@/app/(public)/docs/_data/scan-flags";

describe("FlagRow", () => {
  beforeEach(() => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  });
  it("renders the flag and default value", () => {
    render(<FlagRow flag="--workers" defaultValue="auto">Worker count.</FlagRow>);
    expect(screen.getByText("--workers")).toBeInTheDocument();
    expect(screen.getByText("auto")).toBeInTheDocument();
  });
  it("renders an Enterprise badge when enterpriseOnly", () => {
    render(<FlagRow flag="--upload" enterpriseOnly>Upload.</FlagRow>);
    expect(screen.getByText("Enterprise")).toBeInTheDocument();
  });
  it("renders a status pill when status is provided", () => {
    render(<FlagRow flag="--experimental-foo" status="preview">Preview.</FlagRow>);
    expect(screen.getByText("preview")).toBeInTheDocument();
  });
  it("copy button copies the flag itself to clipboard", async () => {
    render(<FlagRow flag="--diff">Diff mode.</FlagRow>);
    fireEvent.click(screen.getByRole("button", { name: "Copy flag" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("--diff"));
  });
});

describe("ENV_VARS redaction risk column", () => {
  it("at least one ENV_VARS entry declares redactionRisk", () => {
    expect(ENV_VARS.some(e => typeof e.redactionRisk === "string" && e.redactionRisk.length > 0)).toBe(true);
  });

  it("documents the bounded Enterprise-only MG_LICENSE_OFFLINE contract", () => {
    const offline = ENV_VARS.find(e => e.name === "MG_LICENSE_OFFLINE");
    expect(offline?.purpose).toContain("Enterprise only");
    expect(offline?.purpose).toContain("Credits still require MetricGuard API access");
    expect(offline?.purpose).toContain("revoked-JTI updates");
    expect(offline?.purpose).toContain("does not block explicit uploads");
    expect(offline?.purpose).toContain("locally configured telemetry providers");
    expect(offline?.purpose).toContain("firewall, container, or runner");
    expect(offline?.purpose).not.toContain("no license network calls");
  });
});

describe("SCAN_FLAG_GROUPS", () => {
  it("every flag's status (when set) is one of stable | preview | deprecated", () => {
    for (const g of SCAN_FLAG_GROUPS) {
      for (const f of g.flags) {
        if (f.status !== undefined) {
          expect(["stable", "preview", "deprecated"]).toContain(f.status);
        }
      }
    }
  });
});
