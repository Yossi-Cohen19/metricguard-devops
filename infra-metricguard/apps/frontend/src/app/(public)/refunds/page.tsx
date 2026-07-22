import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Refund And Cancellation Policy - MetricGuard",
  description: "MetricGuard refund, credit, cancellation, and failed-upload policy.",
  alternates: { canonical: "/refunds" },
};

export default function RefundsPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-20 md:px-6 md:py-28">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
        Legal
      </p>
      <h1 className="mt-4 text-4xl font-extrabold tracking-tight md:text-5xl">
        Refund And Cancellation Policy
      </h1>
      <p className="mt-4 text-sm text-muted-foreground">Last updated June 29, 2026.</p>

      <p className="mt-8 text-sm leading-7 text-muted-foreground">
        This policy applies to purchases from MetricGuard, Corp., a Delaware corporation with its
        business address at 131 Continental Dr, Suite 305, Newark, DE 19713, USA.
      </p>

      <div className="mt-10 space-y-8 text-sm leading-7 text-muted-foreground">
        <section>
          <h2 className="text-xl font-semibold text-foreground">Credits</h2>
          <p className="mt-3">
            Credit purchases are generally final once completed in Stripe. Failed or incomplete
            scans and failed uploads should not consume credits. If a billing or metering error
            occurs, contact support with the report ID, checkout session, invoice, or credit
            reservation details so MetricGuard can investigate.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Enterprise Subscriptions</h2>
          <p className="mt-3">
            Enterprise subscriptions renew according to the active Stripe checkout, customer
            portal, invoice, or written agreement. Cancellation normally stops renewal at the end
            of the current billing period unless a separate written agreement says otherwise.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Exceptions</h2>
          <p className="mt-3">
            Refund exceptions, goodwill credits, payment reversals, and credit adjustments are
            handled by support and must be approved before money movement or credit changes are
            made. Refunds are processed in Stripe; credit grants or clawbacks are tracked
            separately inside MetricGuard.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Contact</h2>
          <p className="mt-3">
            Email{" "}
            <a className="text-emerald-300 hover:underline" href="mailto:support@metricguard.io">
              support@metricguard.io
            </a>{" "}
            with your org name, invoice or checkout ID, report ID if relevant, and a redacted
            description of the issue.
          </p>
        </section>
      </div>
    </main>
  );
}
