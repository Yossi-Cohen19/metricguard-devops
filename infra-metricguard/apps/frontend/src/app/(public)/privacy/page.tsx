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
          <h2 className="text-xl font-semibold text-foreground">Data Controller</h2>
          <p className="mt-3">
            MetricGuard, Corp., a Delaware corporation with its business address at 131 Continental
            Dr, Suite 305, Newark, DE 19713, USA, is the controller responsible for the personal
            data described in this policy. Privacy questions and requests are directed to
            support@metricguard.io, subject to the verification process described under Privacy
            Requests below.
          </p>
        </section>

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
          <h2 className="text-xl font-semibold text-foreground">Live Cardinality Feedback</h2>
          <p className="mt-3">
            Enterprise LCFL is opt-in. Dashboard-managed provider credentials can be configured
            for Prometheus, Datadog, AWS CloudWatch, GCP Cloud Monitoring, Azure Monitor,
            Grafana Mimir, Grafana Tempo, and SigNoz. The CLI can also use
            environment-provided provider credentials when explicitly enabled by your organization.
          </p>
          <p className="mt-3">
            Dashboard-managed credentials are encrypted at rest and masked in dashboard responses.
            Provider query results are cached in memory for the current scan. Reports can include
            the observed provider, observation window, observed cardinality, and LCFL status for a
            finding, but they do not include the provider credential.
          </p>
          <p className="mt-3">
            Slack, Jira, and LCFL telemetry connections are customer-directed integrations. They
            stay off until your organization configures or enables them, and data sent to them is
            handled under your organization&apos;s agreement with the selected provider.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Retention And Deletion</h2>
          <p className="mt-3">
            Hosted scan reports are normally retained for 90 days. When a report reaches the end
            of that period, MetricGuard deletes the report and its attached findings from active
            systems through the regular retention process.
          </p>
          <p className="mt-3">
            An authorized organization administrator may ask us to delete a hosted report earlier.
            We verify the requester, confirm the organization and scope, create an auditable
            support record, and keep destructive production actions behind our approval process.
          </p>
          <p className="mt-3">
            Some records may need to remain after a deletion request. These can include payment
            and accounting records, fraud and abuse records, security records, administrative
            audit history, and information we must retain for legal obligations or a dispute.
            Deleting data from active systems does not immediately erase backup copies. Backup
            copies age out under the applicable backup schedule and are not restored for ordinary
            product use after a verified deletion.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Privacy Requests</h2>
          <p className="mt-3">
            To request access to, correction of, export of, or deletion of your organization&apos;s
            hosted MetricGuard data, email{" "}
            <a className="text-emerald-300 hover:underline" href="mailto:support@metricguard.io">
              support@metricguard.io
            </a>
            . Write from an address associated with your organization and include the organization
            name and the type of request. Do not send license keys, provider credentials, reports,
            or confidential source code by email.
          </p>
          <p className="mt-3">
            We verify that the requester is an authorized organization administrator before we
            act, then record the request in a support ticket and audit trail. We may ask for more
            information to identify the relevant account or report. Destructive actions remain
            subject to MetricGuard&apos;s approval controls, and timing follows applicable law and the
            verified process. MetricGuard does not currently provide a self-service privacy export
            or organization-deletion button.
          </p>
          <p className="mt-3">
            Review the{" "}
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
