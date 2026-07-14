import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { CREDIT_BASE_PRICE, ENTERPRISE_MONTHLY_USD } from "@/lib/pricing";
import { IMPACT_EXAMPLE, formatUsd } from "@/lib/impact-methodology";
import { SpotlightCard } from "@/components/landing/spotlight-card.client";
import { ScrollReveal } from "@/components/landing/scroll-reveal";

// 2026-06-09 — full restyle. Two paid paths (Credits, Enterprise) — no
// "Open Source CLI" tier, no "MOST POPULAR" SaaS badge, no blue-primary
// chrome. Matches the emerald/cyan vocabulary used by the hero / capabilities
// / ROI / LCFL sections so the page reads as one design system.
//
// Enterprise card leads with the value headline ("Unlimited CI/CD gates")
// instead of the Enterprise price number — the price stays as supporting text so the
// card sells the outcome, not the SKU.

const CREDITS_HIGHLIGHTS = [
  "The same scanning engines used by Enterprise",
  "GitHub Action, policies, reports, and optional dashboard upload",
  "Credits never expire",
];

const ENTERPRISE_HIGHLIGHTS = [
  "Unlimited scans and dashboard uploads",
  "Staged-file scans and generated pull-request comment files",
  "Live Cardinality Feedback with explicitly enabled providers",
  "Offline and private deployment controls by arrangement",
];

export function PricingPreview() {
  return (
    <section id="pricing" className="border-b border-border">
      <div className="mx-auto max-w-5xl px-4 py-20 md:px-6 md:py-28">
        <ScrollReveal className="mb-10 text-center">
          <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
            {`One $${CREDIT_BASE_PRICE} scan can flag a modeled ${formatUsd(IMPACT_EXAMPLE.monthlyCostUsd)}/month label before it ships.`}
          </h2>
          <p className="mt-3 text-muted-foreground">
            Example: {IMPACT_EXAMPLE.cardinality.toLocaleString()} distinct `{IMPACT_EXAMPLE.label}` values at{" "}
            ${IMPACT_EXAMPLE.unitPriceUsd.toFixed(2)}/series/mo on {IMPACT_EXAMPLE.platformLabel}.{" "}
            <Link href={IMPACT_EXAMPLE.methodologyHref} className="text-emerald-300 underline-offset-4 hover:underline">
              See methodology
            </Link>
            .
          </p>
        </ScrollReveal>

        <div className="grid gap-6 md:grid-cols-2">
          {/* Credits */}
          <ScrollReveal delay={0.08}>
          <SpotlightCard className="rounded-2xl">
          <article
            data-testid="landing-pricing-card-credits"
            className="group relative flex h-full flex-col rounded-2xl border border-white/10 bg-card/40 p-8 transition-colors hover:border-emerald-400/30 hover:bg-card/60"
          >
            <header className="mb-6">
              <p className="text-xs font-medium uppercase tracking-wider text-emerald-300/80">Credits</p>
              <h3 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
                Flexible scans without a subscription
              </h3>
              <p className="mt-3 text-sm text-muted-foreground">
                <span className="font-mono text-base tabular-nums text-foreground">${CREDIT_BASE_PRICE}</span>
                <span className="ml-1">/ completed scan · Credits do not expire</span>
              </p>
            </header>
            <ul className="mb-8 space-y-3 text-sm">
              {CREDITS_HIGHLIGHTS.map((h) => (
                <li key={h} className="flex items-start gap-2">
                  <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <span className="text-foreground">{h}</span>
                </li>
              ))}
            </ul>
            <Link
              href="/sign-up?plan=payg"
              className="mt-auto inline-flex items-center justify-center rounded-lg border border-white/15 bg-white/[0.03] px-4 py-2.5 text-sm font-medium text-foreground transition-colors hover:border-emerald-400/40 hover:bg-emerald-400/10 hover:text-emerald-200"
            >
              Buy credits
            </Link>
          </article>
          </SpotlightCard>
          </ScrollReveal>

          {/* Enterprise — value-first, price as supporting text */}
          <ScrollReveal delay={0.16}>
          <SpotlightCard className="rounded-2xl">
          <article
            data-testid="landing-pricing-card-enterprise"
            className="group relative flex h-full flex-col rounded-2xl border border-emerald-400/30 bg-card/50 p-8 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-emerald-400/50"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/40 to-transparent"
            />
            <header className="mb-6">
              <p className="text-xs font-medium uppercase tracking-wider text-emerald-300">Enterprise</p>
              <h3 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
                Unlimited CI/CD gates
              </h3>
              <p className="mt-3 text-sm text-muted-foreground">
                <span className="font-mono text-base tabular-nums text-foreground">${ENTERPRISE_MONTHLY_USD}</span>
                <span className="ml-1">/ month list price · email sales for on-prem / air-gap</span>
              </p>
            </header>
            <ul className="mb-8 space-y-3 text-sm">
              {ENTERPRISE_HIGHLIGHTS.map((h) => (
                <li key={h} className="flex items-start gap-2">
                  <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <span className="text-foreground">{h}</span>
                </li>
              ))}
            </ul>
            <Link
              data-testid="landing-pricing-cta-buy-enterprise"
              href="/sign-up?plan=enterprise"
              className="mt-auto inline-flex items-center justify-center rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-400"
            >
              Buy Enterprise
            </Link>
          </article>
          </SpotlightCard>
          </ScrollReveal>
        </div>

        <div className="mt-10 flex justify-center">
          <Link
            href="/pricing"
            className="inline-flex items-center gap-1 text-sm font-medium text-emerald-300 underline-offset-4 hover:underline"
          >
            Compare full pricing
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}
