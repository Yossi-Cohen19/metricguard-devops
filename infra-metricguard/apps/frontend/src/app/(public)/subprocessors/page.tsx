import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Subprocessors - MetricGuard",
  description: "MetricGuard subprocessors and data-processing roles for authentication, billing, hosting, and support.",
  alternates: { canonical: "/subprocessors" },
};

const subprocessors = [
  {
    name: "Amazon Web Services",
    role: "Hosted application infrastructure, database, backups, logs, secrets, object storage, networking, and service operations.",
    data: "Account and organization identifiers, hosted scan reports and findings, integration configuration, operational logs, encrypted secrets, and backup copies.",
  },
  {
    name: "Stripe",
    role: "Checkout, subscriptions, credit purchases, invoices, customer portal, refunds, tax configuration, and payment webhooks.",
    data: "Billing contact and organization information, Stripe customer and subscription identifiers, purchase and invoice records, and payment status. MetricGuard does not store full card details.",
  },
  {
    name: "Clerk",
    role: "Authentication, sessions, organization membership, and user identity for the hosted dashboard.",
    data: "User and organization identifiers, email and profile information managed through Clerk, sessions, and membership data.",
  },
] as const;

const customerDirectedIntegrations = [
  {
    name: "Customer Slack",
    data: "Scan-summary or finding alert content, including the connected organization's finding and repository context selected by the integration.",
  },
  {
    name: "Customer Jira",
    data: "Finding details needed to create or update an issue, together with the configured project and account context.",
  },
  {
    name: "Customer-selected telemetry providers",
    data: "Read requests for metric or label cardinality using the endpoint and credentials the organization provides. Supported destinations are Prometheus, Datadog, AWS CloudWatch, GCP Cloud Monitoring, Azure Monitor, Grafana Mimir, Grafana Tempo, and SigNoz.",
  },
] as const;

export default function SubprocessorsPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-20 md:px-6 md:py-28">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
        Legal
      </p>
      <h1 className="mt-4 text-4xl font-extrabold tracking-tight md:text-5xl">
        Subprocessors
      </h1>
      <p className="mt-4 text-sm text-muted-foreground">Last updated July 14, 2026.</p>
      <p className="mt-8 text-sm leading-7 text-muted-foreground">
        MetricGuard, Corp., a Delaware corporation, uses service providers to operate the hosted
        product. The table below
        describes the core providers and data flows verified for this page. Enterprise agreements
        may include a separate data processing addendum, region commitment, or change-notice
        process.
      </p>

      <div className="mt-10 overflow-x-auto rounded-lg border border-border">
        <table className="min-w-[720px] w-full border-collapse text-left text-sm">
          <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="border-b border-border px-4 py-3">Provider</th>
              <th className="border-b border-border px-4 py-3">Purpose</th>
              <th className="border-b border-border px-4 py-3">Data categories</th>
            </tr>
          </thead>
          <tbody>
            {subprocessors.map((item) => (
              <tr key={item.name} className="border-b border-border last:border-b-0">
                <td className="px-4 py-4 font-medium text-foreground">{item.name}</td>
                <td className="px-4 py-4 text-muted-foreground">{item.role}</td>
                <td className="px-4 py-4 text-muted-foreground">{item.data}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="mt-12">
        <h2 className="text-2xl font-semibold text-foreground">Customer-Directed Integrations</h2>
        <p className="mt-3 text-sm leading-7 text-muted-foreground">
          MetricGuard can send data to services an organization chooses to connect. These
          integrations stay off until the organization configures or enables them. They receive
          data on the organization&apos;s instructions and are not part of MetricGuard&apos;s default
          processing path. Their handling of that data is governed by the organization&apos;s
          agreement with the selected provider.
        </p>

        <div className="mt-6 overflow-x-auto rounded-lg border border-border">
          <table className="min-w-[640px] w-full border-collapse text-left text-sm">
            <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="border-b border-border px-4 py-3">Integration</th>
                <th className="border-b border-border px-4 py-3">Data sent when used</th>
              </tr>
            </thead>
            <tbody>
              {customerDirectedIntegrations.map((item) => (
                <tr key={item.name} className="border-b border-border last:border-b-0">
                  <td className="px-4 py-4 font-medium text-foreground">{item.name}</td>
                  <td className="px-4 py-4 text-muted-foreground">{item.data}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
