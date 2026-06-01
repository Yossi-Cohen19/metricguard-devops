export interface PricingFaqItem {
  id: string;
  question: string;
  answer: string;
}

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
    id: 'faq-volume-pricing',
    question: 'Is there volume pricing above 50 scans per month?',
    answer:
      'Yes. Enterprise plans start at $800/mo for unlimited scans. For very high-volume requirements (500+ scans/day) contact us for a custom quote.',
  },
  {
    id: 'faq-free-tier',
    question: 'Is there a free tier?',
    answer:
      'The Community (OSS) edition is free forever — Semgrep layer only, no DFA/SSA analysis, no SARIF upload. A 14-day Enterprise trial is available on request.',
  },
  {
    id: 'faq-ci-integration',
    question: 'Does the price change if I run scans in CI on every PR?',
    answer:
      'Each CI run is one scan. Use `--staged` or `--diff origin/main` in PR mode to scan only changed files — those still count as one scan but complete faster and cost the same.',
  },
  {
    id: 'faq-sarif-upload',
    question: 'Is SARIF upload included in all plans?',
    answer:
      'SARIF upload (`--upload`) requires an Enterprise or Pay-as-you-Go license. Community edition produces local SARIF output but cannot push to the SaaS dashboard.',
  },
  {
    id: 'faq-refund-policy',
    question: 'What is the refund policy for credits?',
    answer:
      'Unused credits purchased in the last 30 days are fully refundable. Credits older than 30 days are non-refundable. Enterprise subscriptions can be cancelled at any time; prorated refunds are available within the first 7 days of a billing cycle.',
  },
  {
    id: 'faq-team-billing',
    question: 'Can multiple team members share one license?',
    answer:
      'Yes. Enterprise licenses are org-scoped via Clerk — every member of your Clerk organisation shares the same license key. Pay-as-you-Go credits are also org-scoped.',
  },
] as const;
