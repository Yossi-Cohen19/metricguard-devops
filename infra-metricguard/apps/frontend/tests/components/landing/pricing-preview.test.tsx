import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { PricingPreview } from "@/components/landing/pricing-preview";
import { CREDIT_BASE_PRICE, ENTERPRISE_MONTHLY_USD } from "@/lib/pricing";

describe("<PricingPreview /> (Spec 3 §4.1 row 9 — demoted)", () => {
  // 2026-06-09 — landing pricing-preview rewrite. "Pay-as-you-Go" eyebrow
  // replaced with "Credits". Enterprise card now leads with a value
  // headline ("Unlimited CI/CD gates") + Enterprise price as supporting text. The
  // dollar tokens still ship; the assertion just reads from the new
  // dedicated card testids so future structural moves are easier to spot.
  it("renders the Credits card with the live base-price token", () => {
    render(<PricingPreview />);
    expect(screen.getByText(`$${CREDIT_BASE_PRICE}`)).toBeInTheDocument();
    expect(screen.getByTestId('landing-pricing-card-credits')).toBeInTheDocument();
  });

  it("renders the Enterprise card with the live monthly price as supporting text + value headline", () => {
    render(<PricingPreview />);
    const ent = screen.getByTestId('landing-pricing-card-enterprise');
    expect(ent).toBeInTheDocument();
    // Price still ships, but no longer a hero-sized number.
    expect(ent.textContent).toContain(`$${ENTERPRISE_MONTHLY_USD}`);
    // Value-first headline replaces the prior "MOST POPULAR" badge.
    expect(ent.textContent).toMatch(/unlimited ci\/cd gates/i);
    expect(ent.textContent).not.toMatch(/most popular/i);
  });

  // 2026-06-09 (v3) — Enterprise card primary CTA is the self-serve
  // "Buy Enterprise" Stripe checkout (/sign-up?plan=enterprise). The
  // earlier "Email sales" CTA is gone; on-prem / air-gap routing is
  // covered by the email-sales line baked into the price supporting
  // text and the EnterpriseContactCta band below the FAQ.
  it("Enterprise card primary CTA is 'Buy Enterprise' (Stripe checkout) — NOT 'Email sales'", () => {
    render(<PricingPreview />);
    const ent = screen.getByTestId('landing-pricing-card-enterprise');
    const cta = within(ent).getByRole('link', { name: /buy enterprise/i });
    expect(cta).toHaveAttribute('href', '/sign-up?plan=enterprise');
    // Negative pin: no "Email sales" button on the landing preview anymore.
    expect(within(ent).queryByRole('link', { name: /email sales/i })).toBeNull();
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

describe("<PricingPreview /> — M3 Task 2 Commit B reveal wiring", () => {
  beforeEach(() => {
    document.documentElement.dataset.snapshot = "true";
  });
  afterEach(() => {
    delete document.documentElement.dataset.snapshot;
  });

  it("renders both pricing cards visible at first paint under snapshot mode (per-card ScrollReveal)", () => {
    render(<PricingPreview />);
    const credits = screen.getByTestId("landing-pricing-card-credits");
    const enterprise = screen.getByTestId("landing-pricing-card-enterprise");
    expect(credits).toBeVisible();
    expect(enterprise).toBeVisible();
  });

  it("section heading is visible at first paint under snapshot mode", () => {
    const { container } = render(<PricingPreview />);
    const heading = container.querySelector("h2");
    expect(heading).toBeInTheDocument();
    expect(heading).toBeVisible();
  });

  it("no ancestor of the Credits card has opacity:0 in snapshot mode", () => {
    render(<PricingPreview />);
    const card = screen.getByTestId("landing-pricing-card-credits");
    let parent: HTMLElement | null = card as HTMLElement;
    while (parent && parent !== document.body) {
      expect(getComputedStyle(parent).opacity).not.toBe("0");
      parent = parent.parentElement;
    }
  });

  it("no ancestor of the Enterprise card has opacity:0 in snapshot mode", () => {
    render(<PricingPreview />);
    const card = screen.getByTestId("landing-pricing-card-enterprise");
    let parent: HTMLElement | null = card as HTMLElement;
    while (parent && parent !== document.body) {
      expect(getComputedStyle(parent).opacity).not.toBe("0");
      parent = parent.parentElement;
    }
  });
});
