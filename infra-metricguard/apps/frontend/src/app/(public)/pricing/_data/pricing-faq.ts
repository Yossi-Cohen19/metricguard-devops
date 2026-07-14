export interface PricingFaqItem {
  id: string;
  question: string;
  answer: string;
}

// 2026-06-09 — copy realigned with the actual licensing model. Removed the
// public 14-day free trial language (no public trial exists), tightened the
// refund policy ("credit purchases are final"), and constrained self-hosted
// claims to "by arrangement for qualified Enterprise deployments". Offline
// scanning is Enterprise-only and still requires deployment-level egress controls.
// Volume answer now points above 50 credits to sales-led conversation rather
// than self-serve.
export const PRICING_FAQ: readonly PricingFaqItem[] = [
  {
    id: 'faq-what-is-a-scan',
    question: 'What counts as a scan?',
    answer:
      'One scan is a single invocation of `metricguard scan` against a repository, regardless of how many files or findings it produces. Running the same repo twice counts as two scans.',
  },
  {
    id: 'faq-do-credits-expire',
    question: 'Do credits expire?',
    answer:
      'Pay-as-you-Go credits never expire — they stay in your account until used. Enterprise is a monthly subscription that resets on your billing date.',
  },
  {
    id: 'faq-evaluate-before-buying',
    question: 'Can I evaluate MetricGuard before buying?',
    answer:
      'There is no public free trial of the scanner. We occasionally publish limited credit coupons, and Enterprise evaluations are handled by email for qualified teams. Email contact@metricguard.io with your repo count, CI provider, and telemetry backend, and we will route you to the right path.',
  },
  {
    id: 'faq-enterprise-billing',
    question: 'How does Enterprise billing work?',
    answer:
      'Enterprise is a flat $750/month invoiced via Stripe in USD (EUR/GBP on request). Unlimited scans across every repo in your Clerk org, with LCFL, compliance evidence, and the executive report unlocked. Annual prepay with a discount is available on request; the subscription can be cancelled at any time and stops at the end of the current billing cycle.',
  },
  {
    id: 'faq-air-gap',
    question: 'What about air-gap or offline environments?',
    answer:
      'Credits require MetricGuard API access to reserve and complete each scan credit, so Credits cannot scan offline. Enterprise can scan with an installed signed license and `MG_LICENSE_OFFLINE=1`. The flag disables MetricGuard license refresh, revoked-JTI updates, and dashboard-managed LCFL configuration fetches, but it does not block explicit uploads, scanner-side locally configured telemetry providers, dependency/build-tool networking, or all process egress. For a true no-egress deployment, omit uploads, disable external providers (or allow only approved in-network providers), preload dependencies and toolchains, and enforce egress at the firewall, container, or runner.',
  },
  {
    id: 'faq-self-hosted',
    question: 'Is there a self-hosted option?',
    answer:
      'Self-hosted / on-prem is available only by arrangement for qualified Enterprise deployments. Email contact@metricguard.io with environment (AWS / GCP / Azure / on-prem), compliance requirements, and team size; we ship the OpenTofu modules we use to deploy production once the engagement is qualified.',
  },
  {
    id: 'faq-refund-policy',
    question: 'What is the refund policy for credits?',
    answer:
      'Credit purchases are final and non-refundable. Failed or incomplete scans do not consume credits; unused credits remain in the account until used. Enterprise subscriptions can be cancelled at any time and stop at the end of the current billing cycle.',
  },
  {
    id: 'faq-volume-pricing',
    question: 'What about volume above 50 credits or private deployment?',
    answer:
      'Above 50 credits per month, or for any private / on-prem / air-gap deployment, email contact@metricguard.io. Most teams running MetricGuard on every PR land on Enterprise faster than the per-credit math suggests; we will recommend whichever path is cheaper for your workload.',
  },
] as const;
