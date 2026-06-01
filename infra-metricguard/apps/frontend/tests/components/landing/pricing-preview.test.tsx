import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { PricingPreview } from "@/components/landing/pricing-preview";
import { CREDIT_BASE_PRICE, ENTERPRISE_MONTHLY_USD } from "@/lib/pricing";

describe("<PricingPreview /> (Spec 3 §4.1 row 9 — demoted)", () => {
  it("renders the PAYG card with the live $50 price token", () => {
    render(<PricingPreview />);
    expect(screen.getByText(`$${CREDIT_BASE_PRICE}`)).toBeInTheDocument();
    expect(screen.getByText(/pay-as-you-go/i)).toBeInTheDocument();
  });

  it("renders the Enterprise card with the live $999/mo price token", () => {
    render(<PricingPreview />);
    expect(screen.getByText(`$${ENTERPRISE_MONTHLY_USD}`)).toBeInTheDocument();
    expect(screen.getByText(/enterprise/i)).toBeInTheDocument();
  });

  it("links out to /pricing with `Compare full pricing` CTA", () => {
    render(<PricingPreview />);
    const link = screen.getByRole("link", { name: /compare full pricing/i });
    expect(link).toHaveAttribute("href", "/pricing");
  });

  it("does NOT render the full credit-bundle ladder (demoted view)", () => {
    render(<PricingPreview />);
    expect(screen.queryByText(/volume bundles/i)).toBeNull();
    expect(screen.queryByText(/25 credits/i)).toBeNull();
  });
});
