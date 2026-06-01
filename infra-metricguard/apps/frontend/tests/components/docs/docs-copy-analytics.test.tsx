import { render } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { DocsCopyAnalytics } from "@/components/docs/docs-copy-analytics.client";

const emitSpy = vi.fn();
vi.mock('@/lib/marketing/analytics', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, emitMarketingEvent: (...args: unknown[]) => emitSpy(...args) };
});

describe("DocsCopyAnalytics", () => {
  beforeEach(() => { emitSpy.mockReset(); });

  it("forwards mg:docs_copy CustomEvent target='flag' to docs_copy_button_click", () => {
    render(<DocsCopyAnalytics />);
    window.dispatchEvent(new CustomEvent("mg:docs_copy", { detail: { target: "flag" } }));
    expect(emitSpy).toHaveBeenCalledWith("docs_copy_button_click", { target: "flag" });
  });

  it("normalizes a YAML filename to target='yaml'", () => {
    render(<DocsCopyAnalytics />);
    window.dispatchEvent(new CustomEvent("mg:docs_copy", { detail: { target: ".github/workflows/metricguard.yml" } }));
    expect(emitSpy).toHaveBeenCalledWith("docs_copy_button_click", { target: "yaml" });
  });

  it("defaults to target='command' for unknown strings", () => {
    render(<DocsCopyAnalytics />);
    window.dispatchEvent(new CustomEvent("mg:docs_copy", { detail: { target: "code" } }));
    expect(emitSpy).toHaveBeenCalledWith("docs_copy_button_click", { target: "command" });
  });
});
