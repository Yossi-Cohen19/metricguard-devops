import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Service - MetricGuard",
  description: "MetricGuard terms for the CLI, dashboard, credits, uploads, and Enterprise service.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-20 md:px-6 md:py-28">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
        Legal
      </p>
      <h1 className="mt-4 text-4xl font-extrabold tracking-tight md:text-5xl">
        Terms of Service
      </h1>
      <p className="mt-4 text-sm text-muted-foreground">Last updated July 14, 2026.</p>

      <div className="mt-10 space-y-8 text-sm leading-7 text-muted-foreground">
        <section>
          <h2 className="text-xl font-semibold text-foreground">Service</h2>
          <p className="mt-3">
            These Terms of Service form an agreement between the customer and MetricGuard, Corp., a
            Delaware corporation with its business address at 131 Continental Dr, Suite 305, Newark,
            DE 19713, USA (&quot;MetricGuard&quot;).
          </p>
          <p className="mt-3">
            MetricGuard provides a local CLI scanner and optional hosted services for license
            activation, credit billing, report upload, dashboard history, and Enterprise live
            cardinality feedback. The scanner is designed to run on customer-controlled source
            code. Hosted upload and live provider integrations are opt-in.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Accounts And Access</h2>
          <p className="mt-3">
            You are responsible for protecting account credentials, license keys, API keys, and
            live-provider credentials. You may not bypass access controls, share credentials
            outside your organization, interfere with service operation, or use MetricGuard to
            process data you are not authorized to scan or upload.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Credits And Enterprise</h2>
          <p className="mt-3">
            Credits are used for pay-as-you-go scans. A completed Credits scan uses one credit
            when MetricGuard finishes the local report. Adding dashboard upload to that scan does
            not add another charge. If dashboard delivery fails, the completed scan credit remains
            used because the local scan completed.
          </p>
          <p className="mt-3">
            A valid scan receipt links an inline or later standalone upload to the scan that
            already used its credit. A standalone upload without a scan receipt is metered
            separately when the report is stored. If a supplied receipt cannot be redeemed,
            MetricGuard rejects the upload instead of falling back to a new charge.
          </p>
          <p className="mt-3">
            Enterprise subscriptions include unlimited scans and automation for the subscribed
            organization, subject to the active order or written agreement.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Customer Data</h2>
          <p className="mt-3">
            MetricGuard scans repositories locally by default. If you choose to upload a report,
            it may contain file paths, code snippets, finding messages, evidence, remediation
            details, fingerprints, repository information, and scan details.
          </p>
          <p className="mt-3">
            A scan-generated upload does not send the repository as a source tree. The standalone
            upload command sends the report file you provide. Please review reports and apply your
            organization&apos;s approved upload settings before sending them.
          </p>
          <p className="mt-3">
            Do not upload secrets, regulated data, or confidential third-party information unless
            your organization has approved that use.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Support And Changes</h2>
          <p className="mt-3">
            MetricGuard may update the service, scanner, rules, billing flows, and documentation.
            Public support is best-effort unless a separate written Enterprise agreement states
            otherwise. For product support, technical problems, billing help, privacy requests,
            or security reports, contact{" "}
            <a className="text-emerald-300 hover:underline" href="mailto:support@metricguard.io">
              support@metricguard.io
            </a>
            . For sales, Enterprise evaluations, and general business inquiries, contact{" "}
            <a className="text-emerald-300 hover:underline" href="mailto:contact@metricguard.io">
              contact@metricguard.io
            </a>
            .
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Related Policies</h2>
          <p className="mt-3">
            Review the{" "}
            <Link className="text-emerald-300 hover:underline" href="/privacy">
              Privacy Policy
            </Link>
            ,{" "}
            <Link className="text-emerald-300 hover:underline" href="/refunds">
              Refund and Cancellation Policy
            </Link>
            , and{" "}
            <Link className="text-emerald-300 hover:underline" href="/subprocessors">
              Subprocessors
            </Link>
            .
          </p>
        </section>
      </div>
    </main>
  );
}
