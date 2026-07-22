/**
 * Single source of truth for the headline trust numbers shown across
 * landing, pricing, FAQ, and docs. If a number changes, change it HERE
 * and only here. The marketing/trust-numbers.test.ts spec enforces this
 * via a grep over /src for hard-coded literals.
 */
export const SHARED_TRUST_NUMBERS = {
  languages: '22',
  platforms: '40+',
  rulesCount: '2,004',
  dfaEngines: '22',
  ssaEngines: '5',
  ossRepos: '1,500+',
  trapsCount: '20,000+',
  precisionPercent: '94.82%',
  fpSuppressionPercent: '94.4%',

  // Benchmark band (the OSS-corpus scan funnel: scanned → narrowed → flagged → cost).
  // `monthlyCostModeled` is a MODELED figure at vendor list prices — illustrative,
  // not a billed number. Keep the "modeled" framing wherever it renders.
  filesScanned: '~5M',
  candidatesAnalyzed: '~258K',
  provenSafePercent: '95%',
  trueDangersFound: '5,667',
  monthlyCostModeled: '~$34M/mo',
} as const;

export type SharedTrustNumbers = typeof SHARED_TRUST_NUMBERS;
