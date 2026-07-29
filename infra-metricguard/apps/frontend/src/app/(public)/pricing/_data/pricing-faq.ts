export interface PricingFaqItem {
  id: string;
  question: string;
  answer: string;
  /**
   * Optional policy deep-link rendered under the answer. The answer text
   * stays self-contained (it is also the FAQPage JSON-LD acceptedAnswer),
   * so this link is supplementary navigation, never a load-bearing claim.
   */
  link?: { href: string; label: string };
}

// 2026-06-09 — copy realigned with the actual licensing model. Removed the
// public 14-day free trial language (no public trial exists), tightened the
// refund policy (since realigned to the /refunds posture — see D-23 note on
// faq-refund-policy below), and constrained self-hosted
// claims to "by arrangement for qualified Enterprise deployments". Offline
// scanning is Enterprise-only and still requires deployment-level egress controls.
// Volume answer now points above 50 credits to sales-led conversation rather
// than self-serve.
export const PRICING_FAQ: readonly PricingFaqItem[] = [
  {
    id: 'faq-what-is-a-scan',
    question: 'What counts as a scan?',
    answer:
      'One credit covers one completed scan. MetricGuard reserves the credit before analysis and completes it after the local report is written. A completed scan still uses its credit when a policy or severity gate returns a nonzero result. If activation, validation, or credit reservation fails before analysis begins, no credit is consumed. MetricGuard attempts to release the reservation after an interruption or unexpected failure. If completion cannot be confirmed, the CLI keeps the report and writes a reconciliation file so support can resolve the charge.',
  },
  {
    id: 'faq-do-credits-expire',
    question: 'Do credits expire?',
    answer:
      'Purchased Credits remain in your account until they are used. Enterprise is billed as a monthly subscription and does not use scan credits.',
  },
  {
    id: 'faq-evaluate-before-buying',
    question: 'Can I evaluate MetricGuard before buying?',
    answer:
      'Start with Credits and scan a few representative repositories. Each completed scan includes the same analysis engines, machine-readable reports, an executive report, cost estimates where the evidence supports cost attribution, and a compliance evidence file when requested. Credits do not expire. For unlimited CI scanning, Live Cardinality Feedback, offline or on-premises controls, and contracted support, email contact@metricguard.io about Enterprise.',
  },
  {
    id: 'faq-enterprise-billing',
    question: 'How does Enterprise billing work?',
    answer:
      'Enterprise has a $750 monthly list price and includes unlimited scans and dashboard uploads. It also adds staged-file scanning, generated pull-request comment files, Live Cardinality Feedback, offline or on-premises controls, and support terms defined in your agreement. Contact contact@metricguard.io for an Enterprise evaluation or private deployment discussion.',
  },
  {
    id: 'faq-air-gap',
    question: 'What about air-gap or offline environments?',
    answer:
      'Credits scans require access to the MetricGuard API for credit reservation and completion. Enterprise can use an installed signed license with `MG_LICENSE_OFFLINE=1` to skip MetricGuard license refresh, revocation-list refresh, and dashboard-managed provider configuration. The flag does not block uploads, locally configured telemetry providers, dependency downloads, or other process networking. Enforce true no-egress operation at the runner, container, or network boundary.',
  },
  {
    id: 'faq-self-hosted',
    question: 'Is there a self-hosted option?',
    answer:
      'On-premises and private deployments are available by arrangement with Enterprise. Email contact@metricguard.io with your environment, compliance requirements, network boundaries, and expected scan volume. Final artifact and platform details will be documented after the signed release package is published.',
  },
  {
    id: 'faq-refund-policy',
    question: 'What is the refund policy for credits?',
    // 2026-07-22 (D-23) — realigned with the published /refunds posture.
    // The prior "final and non-refundable" wording overstated the policy:
    // /refunds says purchases are "generally final" and that exceptions are
    // reviewed and approved by support. The two surfaces must not disagree.
    answer:
      'Credit purchases are generally final once completed in Stripe, and unused Credits remain in the account until used. Refund exceptions, goodwill credits, and payment reversals are reviewed by support and approved case-by-case before any money movement or credit adjustment is made. A completed scan uses one credit even when its configured finding gate returns a nonzero result. A refusal before analysis does not use a credit, and MetricGuard attempts to release reservations for interrupted or unexpected failures.',
    link: { href: '/refunds', label: 'Read the Refund and Cancellation Policy' },
  },
  {
    id: 'faq-volume-pricing',
    question: 'What about volume above 50 credits or private deployment?',
    answer:
      'Email contact@metricguard.io when you expect to use more than 50 Credits per month or need a private, on-premises, or no-egress deployment. We can compare the self-service Credit bundles with Enterprise for your repository count and CI usage.',
  },
] as const;
