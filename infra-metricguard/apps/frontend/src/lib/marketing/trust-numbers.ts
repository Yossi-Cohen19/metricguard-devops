/**
 * Single source of truth for the headline trust numbers shown across
 * landing, pricing, FAQ, and docs. If a number changes, change it HERE
 * and only here. The marketing/trust-numbers.test.ts spec enforces this
 * via a grep over /src for hard-coded literals.
 */
export const SHARED_TRUST_NUMBERS = {
  languages: '22',
  platforms: '40+',
  rulesCount: '2,063',
  dfaEngines: '22',
  ssaEngines: '5',
  ossRepos: '1,500+',
  trapsCount: '20,000+',
  precisionPercent: '93.69%',
  fpSuppressionPercent: '94.4%',
} as const;

export type SharedTrustNumbers = typeof SHARED_TRUST_NUMBERS;
