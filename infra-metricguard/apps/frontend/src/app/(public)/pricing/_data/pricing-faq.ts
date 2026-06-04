export interface PricingFaqItem {
  id: string;
  question: string;
  answer: string;
}

// Spec §5.5 8-question mandate. Replaces the prior shipping set that drifted
// from spec (faq-free-tier / faq-ci-integration / faq-sarif-upload /
// faq-team-billing). The 4 spec-mandated buyer-objection rows are
// faq-trial-enterprise / faq-enterprise-billing / faq-air-gap /
// faq-self-hosted (Plan 4 Phase 3 Inc 2 Task 2.7).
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
      'Pay-as-you-Go credits never expire — they stay in your account until used. Enterprise flat-rate plans are per-month and reset on your billing date.',
  },
  {
    id: 'faq-trial-enterprise',
    question: 'Can I trial Enterprise?',
    answer:
      'Yes — a 14-day Enterprise trial is available on request. Email sales@metricguard.io with your org and we will provision a temporary license that unlocks LCFL, compliance evidence, and the executive report. No credit card required during the trial.',
  },
  {
    id: 'faq-enterprise-billing',
    question: 'How does Enterprise billing work?',
    answer:
      'Enterprise is a flat $999/mo invoiced monthly via Stripe (USD today; EUR/GBP coming soon). Unlimited scans across every repo in your Clerk org. Annual prepay with discount is available on request; cancel any time and we will prorate the unused portion within the first 7 days of the cycle.',
  },
  {
    id: 'faq-air-gap',
    question: 'What about air-gap / offline environments?',
    answer:
      'Set `MG_LICENSE_OFFLINE=1` to skip the HTTPS refresh check on JWT expiry — the CLI then runs entirely offline using the cached license. Air-gap evaluations come with a downloadable license bundle and a 7-day grace on rotation. SARIF stays local; `--upload` is optional.',
  },
  {
    id: 'faq-self-hosted',
    question: 'Is there a self-hosted option?',
    answer:
      'Yes — Enterprise customers can self-host the SaaS layer (Postgres + Go API + Next.js dashboard) on their own AWS/GCP/Azure account. We ship the OpenTofu modules used to deploy our production environment so you can bring your own KMS, VPC, and IAM. Contact sales for the self-host runbook.',
  },
  {
    id: 'faq-refund-policy',
    question: 'What is the refund policy for credits?',
    answer:
      'Unused credits purchased in the last 30 days are fully refundable. Credits older than 30 days are non-refundable. Enterprise subscriptions can be cancelled at any time; prorated refunds are available within the first 7 days of a billing cycle.',
  },
  {
    id: 'faq-volume-pricing',
    question: 'Is there volume pricing above 50 credits?',
    answer:
      'Yes — the 50-credit bundle already lands at $32/scan. For workloads above ~500 scans/month, Enterprise at $999/mo is almost always cheaper. Above 100K scans/year we offer custom Enterprise contracts; email sales@metricguard.io.',
  },
] as const;
