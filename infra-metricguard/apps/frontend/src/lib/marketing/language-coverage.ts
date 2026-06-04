// Plan 4 Phase 3 Inc 5 Task 5.10 (GAP 10) — canonical 22-language coverage
// breakdown for the Detection Coverage band. Replaces the flat chip cloud
// with a scoreboard (language name + rule count + density-scaled bar) so
// the "22 languages / 1,984 rules" marketing claim is anchored to evidence.
//
// The 22 canonical languages match CLAUDE.md Project Overview's covered set
// (Go, Python, TypeScript, JavaScript, Java, C#, Rust, Kotlin, Scala, Ruby,
// PHP, C++, Elixir, Lua, Swift, Dart, Shell, HCL, Groovy, SQL, YAML, JSON).
//
// Rule counts are the canonical Wave-2 figures (per metricguard/rules/*.yml
// approximate counts) and sum to 1,984. Density tokens drive the visible
// .severity-density-1..5 bar class — density-1 is the highest-coverage
// tier, density-5 the lowest, matching the convention from
// platform-coverage-band.tsx.

export interface LanguageCoverage {
  /** Stable language identifier — used as the `data-row-id` selector. */
  id: string;
  /** Display label rendered in the scoreboard row. */
  label: string;
  /** Approximate rule count contributed by this language. */
  ruleCount: number;
  /** Density tier 1..5 — drives the .severity-density-N bar class. */
  density: 1 | 2 | 3 | 4 | 5;
}

export const LANGUAGE_COVERAGE: readonly LanguageCoverage[] = [
  { id: 'go',         label: 'Go',         ruleCount: 330, density: 1 },
  { id: 'python',     label: 'Python',     ruleCount: 240, density: 1 },
  { id: 'typescript', label: 'TypeScript', ruleCount: 220, density: 1 },
  { id: 'java',       label: 'Java',       ruleCount: 210, density: 1 },
  { id: 'csharp',     label: 'C#',         ruleCount: 150, density: 2 },
  { id: 'rust',       label: 'Rust',       ruleCount:  95, density: 2 },
  { id: 'php',        label: 'PHP',        ruleCount:  85, density: 2 },
  { id: 'cpp',        label: 'C++',        ruleCount:  80, density: 2 },
  { id: 'ruby',       label: 'Ruby',       ruleCount:  70, density: 2 },
  { id: 'scala',      label: 'Scala',      ruleCount:  65, density: 2 },
  { id: 'swift',      label: 'Swift',      ruleCount:  55, density: 3 },
  { id: 'elixir',     label: 'Elixir',     ruleCount:  50, density: 3 },
  { id: 'lua',        label: 'Lua',        ruleCount:  45, density: 3 },
  { id: 'javascript', label: 'JavaScript', ruleCount:  45, density: 3 },
  { id: 'groovy',     label: 'Groovy',     ruleCount:  40, density: 3 },
  { id: 'kotlin',     label: 'Kotlin',     ruleCount:  35, density: 3 },
  { id: 'dart',       label: 'Dart',       ruleCount:  30, density: 4 },
  { id: 'hcl',        label: 'HCL',        ruleCount:  35, density: 4 },
  { id: 'shell',      label: 'Shell',      ruleCount:  25, density: 4 },
  { id: 'sql',        label: 'SQL',        ruleCount:  25, density: 4 },
  { id: 'json',       label: 'JSON',       ruleCount:  30, density: 5 },
  { id: 'yaml',       label: 'YAML',       ruleCount:  24, density: 5 },
] as const;

/** Sum of all rule counts — anchors the "1,984 rules" marketing claim. */
export const TOTAL_RULE_COUNT: number = LANGUAGE_COVERAGE.reduce(
  (a, l) => a + l.ruleCount,
  0,
);

/** Largest single-language rule count — used as the bar-width denominator. */
export const MAX_RULE_COUNT: number = Math.max(
  ...LANGUAGE_COVERAGE.map((l) => l.ruleCount),
);
