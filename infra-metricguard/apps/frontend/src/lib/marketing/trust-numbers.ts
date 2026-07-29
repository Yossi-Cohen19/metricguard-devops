/**
 * Single source of truth for the headline trust numbers shown across
 * landing, pricing, FAQ, and docs. If a number changes, change it HERE
 * and only here. `__tests__/trust-numbers.test.ts` enforces this with a
 * grep over /src for hard-coded literals and pins the inventory counts
 * against the generated rules export.
 *
 * Only *capability inventory* facts live here: how many languages,
 * platforms, rules, and engines ship in the product. Measured benchmark
 * RESULTS are withheld — see WITHHELD_BENCHMARK_CLAIMS below.
 */
export const SHARED_TRUST_NUMBERS = {
  languages: '22',
  platforms: '43+',
  rulesCount: '2,004',
  dfaEngines: '22',
  ssaEngines: '5',
  trapsCount: '20,000+',
} as const;

/**
 * Claim-safe replacements for the benchmark figures that are on hold.
 *
 * Every measured precision / corpus-funnel figure is withheld until each
 * one is bound to a dated, approved benchmark artifact produced at the
 * final shipping SHA. Use these qualitative statements in copy instead of
 * inventing a number, and never reintroduce a figure inline.
 *
 * REBIND-AT-LAUNCH: restore each of the figures below only when its
 * dated benchmark artifact is approved. Flip the surfaces listed with it.
 *
 *   1. precisionPercent      — trap-corpus precision.
 *                              Surfaces: proof-strip "Precision" tile,
 *                              engine-strip "Precision" tile,
 *                              faq-data `vs-semgrep-sonarqube-linter`,
 *                              faq-data `fp-rate-on-real-code`,
 *                              api/og route subtitle, shared/json-ld
 *                              description.
 *   2. fpSuppressionPercent  — share of candidates suppressed as proven
 *                              safe. No live surface; keep it that way
 *                              until rebound.
 *   3. ossRepos              — OSS repositories in the validation corpus.
 *                              Surfaces: proof-strip tile, benchmark-strip
 *                              funnel.
 *   4. filesScanned          — files scanned across that corpus.
 *                              Surface: benchmark-strip funnel.
 *   5. candidatesAnalyzed    — candidates raised by Layer 1 on that corpus.
 *                              Surface: benchmark-strip funnel.
 *   6. provenSafePercent     — candidates auto-suppressed as proven safe.
 *                              Surfaces: benchmark-strip caption AND the
 *                              landing source-to-sink Verdict explainer
 *                              (source-to-sink-data.ts), which carried it
 *                              as PROSE rather than a token — invisible to
 *                              the literal guard, so the phrase guard in
 *                              trust-numbers.test.ts covers that shape.
 *   7. trueDangersFound      — TRUE_DANGER findings on that corpus.
 *                              Surface: benchmark-strip funnel.
 *   8. monthlyCostModeled    — modeled monthly cost at vendor list prices.
 *                              Surface: benchmark-strip funnel.
 *
 * The benchmark funnel band itself is gated by
 * SHOW_BENCHMARK_RESULT_NUMBERS in `components/landing/benchmark-strip.tsx`.
 */
export const WITHHELD_BENCHMARK_CLAIMS = {
  /** Qualitative stand-in for the withheld precision figure. */
  precision: 'precision-first and adversarially audited',
  /** Qualitative stand-in for the withheld corpus-scale figures. */
  corpusScale: 'validated against a large open-source corpus and an internal trap suite',
} as const;

export type SharedTrustNumbers = typeof SHARED_TRUST_NUMBERS;
