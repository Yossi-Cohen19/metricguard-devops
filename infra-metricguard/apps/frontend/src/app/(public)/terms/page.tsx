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
      <p className="mt-4 text-sm text-muted-foreground">Last updated June 29, 2026.</p>

      <div className="mt-10 space-y-8 text-sm leading-7 text-muted-foreground">
        <section>
          <h2 className="text-xl font-semibold text-foreground">Service</h2>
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
            Credits are used for pay-as-you-go scans and dashboard uploads. Failed or incomplete
            uploads should not consume credits. Enterprise subscriptions provide unlimited scans
            and automation for the subscribed organization according to the active order,
            checkout, or written agreement.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Customer Data</h2>
          <p className="mt-3">
            Uploaded SARIF/native reports may include findings, snippets, paths, repository
            metadata, and scan evidence. You control whether uploads include git metadata through
            the CLI flags documented in the product docs. Do not submit secrets, regulated data, or
            third-party confidential data unless your organization has approved that use.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Support And Changes</h2>
          <p className="mt-3">
            MetricGuard may update the service, scanner, rules, billing flows, and documentation.
            Public support is best-effort unless a separate written Enterprise agreement states
            otherwise. Security issues should be reported to{" "}
            <a className="text-emerald-300 hover:underline" href="mailto:security@metricguard.io">
              security@metricguard.io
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
