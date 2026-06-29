import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Subprocessors - MetricGuard",
  description: "MetricGuard subprocessors and data-processing roles for authentication, billing, hosting, analytics, and support.",
  alternates: { canonical: "/subprocessors" },
};

const subprocessors = [
  {
    name: "Amazon Web Services",
    role: "Hosting, database, backups, logs, secrets, object storage, and infrastructure operations.",
  },
  {
    name: "Stripe",
    role: "Checkout, subscriptions, one-time credit purchases, invoices, customer portal, refunds, tax configuration, and payment webhooks.",
  },
  {
    name: "Clerk",
    role: "Authentication, sessions, organization membership, and user identity for the hosted dashboard.",
  },
  {
    name: "PostHog",
    role: "Optional public-website analytics when the production analytics key is configured; not part of the CLI scanner.",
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
      <p className="mt-4 text-sm text-muted-foreground">Last updated June 29, 2026.</p>
      <p className="mt-8 text-sm leading-7 text-muted-foreground">
        MetricGuard uses the following service providers to operate authentication, billing,
        hosting, analytics, support, and related product workflows. Enterprise contracts may
        include a separate DPA, region, or notice process.
      </p>

      <div className="mt-10 overflow-hidden rounded-lg border border-border">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="border-b border-border px-4 py-3">Provider</th>
              <th className="border-b border-border px-4 py-3">Role</th>
            </tr>
          </thead>
          <tbody>
            {subprocessors.map((item) => (
              <tr key={item.name} className="border-b border-border last:border-b-0">
                <td className="px-4 py-4 font-medium text-foreground">{item.name}</td>
                <td className="px-4 py-4 text-muted-foreground">{item.role}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
