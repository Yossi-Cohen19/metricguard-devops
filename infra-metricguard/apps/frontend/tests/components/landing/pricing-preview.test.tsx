import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { PricingPreview } from "@/components/landing/pricing-preview";
import { CREDIT_BASE_PRICE, ENTERPRISE_MONTHLY_USD } from "@/lib/pricing";

describe("<PricingPreview /> (Spec 3 §4.1 row 9 — demoted)", () => {
  // 2026-06-09 — landing pricing-preview rewrite. "Pay-as-you-Go" eyebrow
  // replaced with "Credits". Enterprise card now leads with a value
  // headline ("Unlimited CI/CD gates") + $999 as supporting text. The
  // dollar tokens still ship; the assertion just reads from the new
  // dedicated card testids so future structural moves are easier to spot.
  it("renders the Credits card with the live $50 price token", () => {
    render(<PricingPreview />);
    expect(screen.getByText(`$${CREDIT_BASE_PRICE}`)).toBeInTheDocument();
    expect(screen.getByTestId('landing-pricing-card-credits')).toBeInTheDocument();
  });

  it("renders the Enterprise card with the live $999/mo price as supporting text + value headline", () => {
    render(<PricingPreview />);
    const ent = screen.getByTestId('landing-pricing-card-enterprise');
    expect(ent).toBeInTheDocument();
    // Price still ships, but no longer a hero-sized number.
    expect(ent.textContent).toContain(`$${ENTERPRISE_MONTHLY_USD}`);
    // Value-first headline replaces the prior "MOST POPULAR" badge.
    expect(ent.textContent).toMatch(/unlimited ci\/cd gates/i);
    expect(ent.textContent).not.toMatch(/most popular/i);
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
