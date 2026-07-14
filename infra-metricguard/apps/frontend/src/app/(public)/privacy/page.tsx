import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy - MetricGuard",
  description: "How MetricGuard handles CLI, SaaS, billing, authentication, website, support, and LCFL data.",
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
      <p className="mt-4 text-sm text-muted-foreground">Last updated July 14, 2026.</p>

      <div className="mt-10 space-y-8 text-sm leading-7 text-muted-foreground">
        <section>
          <h2 className="text-xl font-semibold text-foreground">Scanner And Upload Data</h2>
          <p className="mt-3">
            MetricGuard scans your code in your own CLI or CI environment. We do not upload your
            repository automatically.
          </p>
          <p className="mt-3">
            If you choose to upload a report, MetricGuard sends it to the hosted dashboard. Reports
            can include file paths, code snippets surrounding a finding, finding messages, evidence,
            remediation details, fingerprints, cost or live-cardinality information, and scan
            details. By default, MetricGuard also includes the repository URL, commit, and branch so
            the report can be tied to the correct revision.
          </p>
          <p className="mt-3">
            <code>--no-git-metadata</code> and <code>MG_UPLOAD_REDACT_REPO=1</code> leave the
            repository URL, commit, and branch out of the upload envelope.{' '}
            <code>MG_SCAN_HOST_REDACT=1</code> records the host as redacted when MetricGuard creates
            a report. These settings do not remove file paths, code snippets, evidence, or
            information already stored inside the report.
          </p>
          <p className="mt-3">
            License activation, license refresh, and Credits reservation and completion requests do
            not include report content.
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
          <h2 className="text-xl font-semibold text-foreground">Public Website</h2>
          <p className="mt-3">
            The public website does not use a third-party marketing analytics SDK.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Live Cardinality Feedback</h2>
          <p className="mt-3">
            Enterprise LCFL is opt-in. Dashboard-managed provider credentials can be configured
            for Prometheus, Datadog, AWS CloudWatch, GCP Cloud Monitoring, Azure Monitor,
            Grafana Mimir, Grafana Tempo, and SigNoz. The CLI can also use
            environment-provided provider credentials when explicitly enabled by your organization.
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
