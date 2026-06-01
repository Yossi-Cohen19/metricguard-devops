import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { CodeBlock } from "@/components/docs/code-block.client";

describe("CodeBlock", () => {
  beforeEach(() => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  });
  it("renders children inside <pre><code>", () => {
    const { container } = render(<CodeBlock code="pip install metricguard" />);
    expect(container.querySelector("pre code")?.textContent).toBe("pip install metricguard");
  });
  it("renders a copy button with aria-label='Copy code'", () => {
    render(<CodeBlock code="x" />);
    expect(screen.getByRole("button", { name: "Copy code" })).toBeInTheDocument();
  });
  it("clicking copy invokes navigator.clipboard.writeText with the raw code", async () => {
    render(<CodeBlock code="metricguard scan ." />);
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("metricguard scan ."));
  });
  it("button label flips to 'Copied' after click", async () => {
    render(<CodeBlock code="x" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(screen.getByText("Copied")).toBeInTheDocument());
  });
  it("renders the filename header when provided", () => {
    render(<CodeBlock code="name: ci" filename=".github/workflows/metricguard.yml" />);
    expect(screen.getByText(".github/workflows/metricguard.yml")).toBeInTheDocument();
  });
});
