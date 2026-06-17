import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SourceToSinkSection } from "../source-to-sink-section";

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class {
    observe() {}
    disconnect() {}
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("SourceToSinkSection", () => {
  it("renders the heading, subcopy, pipeline and ambient backdrop", () => {
    render(<SourceToSinkSection />);
    expect(
      screen.getByRole("heading", { name: "Five layers. One verdict." }),
    ).toBeInTheDocument();
    expect(screen.getByText(/before it ever reaches the metric sink/i)).toBeInTheDocument();
    expect(screen.getByTestId("source-to-sink-pipeline")).toBeInTheDocument();
    expect(screen.getByTestId("source-to-sink")).toBeInTheDocument(); // ambient container
  });
});
