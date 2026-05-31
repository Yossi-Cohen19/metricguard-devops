import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { HeroSkeleton } from "@/components/hero/hero-skeleton";

describe("HeroSkeleton", () => {
  it("renders the same 400px geometry as the real hero (no CLS)", () => {
    const { container } = render(<HeroSkeleton />);
    const root = container.firstChild as HTMLElement;
    expect(root.className).toMatch(/min-h-\[400px\]/);
    expect(root.getAttribute("aria-busy")).toBe("true");
  });

  it("renders 6 code-line skeleton bars (Spec §5.6 loading state)", () => {
    render(<HeroSkeleton />);
    expect(screen.getAllByTestId("hero-skel-code-line")).toHaveLength(6);
  });

  it("renders cost-panel shimmer placeholder", () => {
    render(<HeroSkeleton />);
    expect(screen.getByTestId("hero-skel-cost")).toBeInTheDocument();
  });
});
