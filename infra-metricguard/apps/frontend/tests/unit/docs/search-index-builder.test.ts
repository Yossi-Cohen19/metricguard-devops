import { describe, it, expect } from 'vitest';
import { buildDocsSearchIndex, type DocsIndexEntry } from '@/lib/docs/search-index-builder';
import { SCAN_FLAG_GROUPS, ENV_VARS } from '@/app/(public)/docs/_data/scan-flags';
import { DOCS_SECTION_MANIFEST } from '@/app/(public)/docs/_data/section-manifest';
import { DOCS_RULE_PREFIXES } from '@/app/(public)/docs/_data/rule-prefixes';

describe('buildDocsSearchIndex', () => {
  const index = buildDocsSearchIndex({
    sections: DOCS_SECTION_MANIFEST,
    flagGroups: SCAN_FLAG_GROUPS,
    envVars: ENV_VARS,
    rulePrefixes: DOCS_RULE_PREFIXES,
  });

  it('returns at least one entry per kind', () => {
    const kinds = new Set(index.map((e) => e.kind));
    expect(kinds).toEqual(new Set(['section', 'flag', 'env', 'rule']));
  });

  it('every entry has id, kind, label, anchor, group', () => {
    for (const e of index as DocsIndexEntry[]) {
      expect(typeof e.id).toBe('string');
      expect(e.id.length).toBeGreaterThan(0);
      expect(['section','flag','env','rule']).toContain(e.kind);
      expect(typeof e.label).toBe('string');
      expect(e.anchor.startsWith('#')).toBe(true);
      expect(typeof e.group).toBe('string');
    }
  });

  it('every flag entry anchors into #scan-flags-<group-id>', () => {
    const flagEntries = index.filter((e) => e.kind === 'flag');
    expect(flagEntries.length).toBe(
      SCAN_FLAG_GROUPS.reduce((n, g) => n + g.flags.length, 0),
    );
    for (const e of flagEntries) {
      expect(e.anchor).toMatch(/^#scan-flags-/);
    }
  });

  it('every env entry anchors to #env-vars and carries redaction flag', () => {
    const envEntries = index.filter((e) => e.kind === 'env');
    expect(envEntries.length).toBe(ENV_VARS.length);
    for (const e of envEntries) {
      expect(e.anchor).toBe('#env-vars');
      expect(typeof e.enterpriseOnly === 'boolean' || e.enterpriseOnly === undefined).toBe(true);
    }
  });

  it('rule entries cover the 7 spec-required prefixes', () => {
    const ruleEntries = index.filter((e) => e.kind === 'rule').map((e) => e.label);
    for (const p of ['MG-PY','MG-GO-SSA','MG-TS','MG-JAVA','MG-CS','MG-YAML','MG-AWS-PY']) {
      expect(ruleEntries).toContain(p);
    }
  });

  it('ids are unique across all entries', () => {
    const ids = index.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('indexes the required upload controls and dashboard LCFL fetch control', () => {
    expect(index.some((entry) => entry.kind === 'flag' && entry.label === '--upload-required')).toBe(true);
    expect(index.some((entry) => entry.kind === 'flag' && entry.label === '--no-git-metadata')).toBe(true);
    expect(index.some((entry) => entry.kind === 'env' && entry.label === 'MG_LCFL_FETCH_CONFIG')).toBe(true);
  });
});
