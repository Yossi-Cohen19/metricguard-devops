import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy - MetricGuard",
  description: "How MetricGuard handles CLI, SaaS, billing, authentication, analytics, support, and LCFL data.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-20 md:px-6 md:py-28">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
        Legal
      </p>
      <h1 className="mt-4 text-4xl font-extrabold tracking-tight md:text-5xl">
        Privacy Policy
      </h1>
      <p className="mt-4 text-sm text-muted-foreground">Last updated June 29, 2026.</p>

      <div className="mt-10 space-y-8 text-sm leading-7 text-muted-foreground">
        <section>
          <h2 className="text-xl font-semibold text-foreground">Scanner And Upload Data</h2>
          <p className="mt-3">
            MetricGuard CLI scans run locally. Managed services receive data when you activate or
            refresh a license, reserve or complete credits, upload reports, or fetch Enterprise
            LCFL configuration. Uploaded reports may include findings, snippets, file paths, rule
            IDs, evidence, and optional repository metadata.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Account, Billing, And Support</h2>
          <p className="mt-3">
            MetricGuard uses Clerk for authentication and organization identity, Stripe for
            checkout, subscriptions, invoices, payments, refunds, and tax-related billing records,
            and AWS infrastructure for hosted application, database, logs, backups, and secrets.
            Support messages may include contact information, report IDs, screenshots, logs, and
            redacted troubleshooting artifacts you choose to send.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Marketing Analytics</h2>
          <p className="mt-3">
            The public website can load PostHog only when the production analytics key is
            configured. The current implementation disables autocapture, pageview, and pageleave
            capture, uses memory persistence, and opts visitors out by default. This is separate
            from the CLI scanner; the CLI does not include a PostHog SDK.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Live Cardinality Feedback</h2>
          <p className="mt-3">
            Enterprise LCFL is opt-in. Dashboard-managed provider credentials can be configured
            for Prometheus, Datadog, AWS CloudWatch, GCP Cloud Monitoring, and Azure Monitor.
            The CLI can also use environment-provided provider credentials for additional
            scanner-side live-provider integrations when explicitly enabled by your organization.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Retention And Deletion</h2>
          <p className="mt-3">
            SARIF reports have a default retention timestamp, and deleting report records also
            removes attached findings. Some records, including billing, security, fraud,
            operational logs, backups, and admin audit logs, may be retained longer where needed
            for legal, accounting, security, or service-integrity reasons. Deletion from live
            systems may not immediately remove data from backups.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Requests</h2>
          <p className="mt-3">
            For privacy, export, or deletion requests, contact{" "}
            <a className="text-emerald-300 hover:underline" href="mailto:support@metricguard.io">
              support@metricguard.io
            </a>
            . Review the{" "}
            <Link className="text-emerald-300 hover:underline" href="/subprocessors">
              subprocessor list
            </Link>
            .
          </p>
        </section>
      </div>
    </main>
  );
}
