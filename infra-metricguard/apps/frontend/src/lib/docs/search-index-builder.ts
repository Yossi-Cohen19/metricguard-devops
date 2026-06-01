import type { FlagGroup, EnvVarSpec as EnvVar } from '@/app/(public)/docs/_data/scan-flags';
import type { DocsSection } from '@/app/(public)/docs/_data/section-manifest';
import type { RulePrefix } from '@/app/(public)/docs/_data/rule-prefixes';

export type DocsIndexEntry = {
  id: string;                   // stable, unique
  kind: 'section' | 'flag' | 'env' | 'rule';
  label: string;                // primary display text
  description: string;          // secondary text (1-line)
  anchor: string;               // '#…' fragment under /docs
  group: string;                // group heading in the palette
  enterpriseOnly?: boolean;
  keywords?: string[];          // extra fuzzy-search bait (synonyms, default values)
};

export type DocsIndexInput = {
  sections: DocsSection[];
  flagGroups: FlagGroup[];
  envVars: EnvVar[];
  rulePrefixes: RulePrefix[];
};

/**
 * Pure transformer — called at build time by docs-search-index.ts and at
 * test time by the unit test. No I/O, no Date.now, no randomness — output
 * is a deterministic function of input.
 */
export function buildDocsSearchIndex(input: DocsIndexInput): DocsIndexEntry[] {
  const out: DocsIndexEntry[] = [];
  for (const s of input.sections) {
    out.push({
      id: `section:${s.id}`,
      kind: 'section',
      label: s.label,
      description: s.blurb,
      anchor: `#${s.id}`,
      group: s.group,
      keywords: [s.id, s.group.toLowerCase()],
    });
  }
  for (const g of input.flagGroups) {
    for (const f of g.flags) {
      out.push({
        id: `flag:${g.id}:${f.flag}`,
        kind: 'flag',
        label: f.flag,
        description: f.help,
        anchor: `#scan-flags-${g.id}`,
        group: g.title,
        enterpriseOnly: f.enterpriseOnly,
        keywords: f.default ? [`default:${f.default}`] : [],
      });
    }
  }
  for (const e of input.envVars) {
    out.push({
      id: `env:${e.name}`,
      kind: 'env',
      label: e.name,
      // EnvVar uses `purpose` (not `help`) — adapt to the shared description field
      description: e.purpose,
      anchor: '#env-vars',
      group: 'Environment variables',
    });
  }
  for (const r of input.rulePrefixes) {
    out.push({
      id: `rule:${r.prefix}`,
      kind: 'rule',
      label: r.prefix,
      description: r.blurb,
      anchor: '#cli-reference', // until /docs/rules/<lang> ships in Inc 8
      group: `Rules — ${r.language}`,
      keywords: [r.language.toLowerCase(), `${r.approxCount} rules`],
    });
  }
  return out;
}
