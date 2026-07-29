import { describe, it, expect } from 'vitest';
import { DOCS_RULE_PREFIXES } from '../rule-prefixes';
import rulesData from '../rules.generated.json';

type GeneratedRule = { id: string; severity: string | null; severityMode: string };
type GeneratedFamily = { id: string; label: string; ruleCount: number; rules: GeneratedRule[] };

const FAMILIES = rulesData.families as GeneratedFamily[];

/**
 * Drift guard for the /docs rules teaser cards.
 *
 * The counts and severity distributions on those cards were hand-maintained
 * literals for months and rotted by up to 9x (MG-PY claimed 312 against an
 * actual 35) because nothing re-derived them from the generated catalog. They
 * are computed from `rules.generated.json` now, and this spec independently
 * re-derives each card so a future hand-edit, or a family rename in the
 * generator, fails here instead of shipping.
 */
const EXPECTED_SOURCE: Record<string, { family: string; idPrefix?: string }> = {
  'MG-PY': { family: 'python' },
  'MG-GO-SSA': { family: 'go', idPrefix: 'MG-GO-SSA' },
  'MG-TS': { family: 'typescript' },
  'MG-JAVA': { family: 'java' },
  'MG-CS': { family: 'csharp' },
  'MG-YAML': { family: 'yaml' },
  'MG-AWS-PY': { family: 'cloud-aws' },
};

function rulesFor(familyId: string, idPrefix?: string): GeneratedRule[] {
  const family = FAMILIES.find((f) => f.id === familyId);
  expect(family, `rules.generated.json is missing family "${familyId}"`).toBeTruthy();
  const rules = family!.rules;
  return idPrefix ? rules.filter((r) => r.id.startsWith(idPrefix)) : rules;
}

describe('DOCS_RULE_PREFIXES is derived from the generated rule catalog', () => {
  it('covers exactly the seven teaser cards', () => {
    expect(DOCS_RULE_PREFIXES.map((c) => c.id).sort()).toEqual(Object.keys(EXPECTED_SOURCE).sort());
  });

  it.each(DOCS_RULE_PREFIXES)('$id count matches the catalog', (card) => {
    const { family, idPrefix } = EXPECTED_SOURCE[card.id];
    const rules = rulesFor(family, idPrefix);
    expect(rules.length).toBeGreaterThan(0);
    expect(card.count).toBe(rules.length);
    expect(card.approxCount).toBe(rules.length);
  });

  it.each(DOCS_RULE_PREFIXES)('$id severity buckets match the catalog', (card) => {
    const { family, idPrefix } = EXPECTED_SOURCE[card.id];
    const rules = rulesFor(family, idPrefix);
    const order = ['info', 'low', 'medium', 'high', 'critical'];
    const expected = order.map(
      (sev) => rules.filter((r) => r.severityMode === 'fixed' && r.severity === sev).length,
    );
    expect(card.severityBuckets).toEqual(expected);
    // Evidence-based rules carry no fixed severity and must not be bucketed.
    const fixed = rules.filter((r) => r.severityMode === 'fixed' && r.severity).length;
    expect(card.severityBuckets.reduce((a, b) => a + b, 0)).toBe(fixed);
  });

  it('does not present the Go SSA sink-model count as a rule count', () => {
    const goSsa = DOCS_RULE_PREFIXES.find((c) => c.id === 'MG-GO-SSA')!;
    // 204 is the sink-model count, not a rule count; it may only appear in the
    // blurb, described as sinks.
    expect(goSsa.count).not.toBe(204);
    expect(goSsa.blurb).toMatch(/sinks/i);
  });

  it('every card links to a family anchor that exists in the catalog', () => {
    for (const card of DOCS_RULE_PREFIXES) {
      const anchor = card.href.split('#')[1];
      expect(FAMILIES.some((f) => f.id === anchor), `no family for ${card.href}`).toBe(true);
    }
  });
});
