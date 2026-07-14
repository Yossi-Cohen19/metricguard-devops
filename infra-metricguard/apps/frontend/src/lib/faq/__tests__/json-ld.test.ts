import { describe, it, expect } from 'vitest';
import { buildFaqJsonLd } from '@/lib/faq/json-ld';
import { AUDIENCE_AWARE_FAQ } from '@/app/(public)/faq/faq-data';

describe('buildFaqJsonLd — Spec §6.2 union (shared + dev + manager)', () => {
  it('schema is FAQPage at the correct @context', () => {
    const ld = buildFaqJsonLd();
    expect(ld['@context']).toBe('https://schema.org');
    expect(ld['@type']).toBe('FAQPage');
  });

  it('mainEntity contains exactly 31 questions (6 shared + 12 dev + 13 manager)', () => {
    const ld = buildFaqJsonLd();
    expect(ld.mainEntity).toHaveLength(31);
  });

  it('every entry is a Question with a nested acceptedAnswer.Answer', () => {
    const ld = buildFaqJsonLd();
    for (const e of ld.mainEntity) {
      expect(e['@type']).toBe('Question');
      expect(typeof e.name).toBe('string');
      expect(e.acceptedAnswer['@type']).toBe('Answer');
      expect(typeof e.acceptedAnswer.text).toBe('string');
      expect(e.acceptedAnswer.text.length).toBeGreaterThan(0);
    }
  });

  it('every question name is unique (no duplicates across blocks — Spec §6.2)', () => {
    const ld = buildFaqJsonLd();
    const names = ld.mainEntity.map((q) => q.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('the shared questions appear first, then developer, then manager', () => {
    const ld = buildFaqJsonLd();
    const sharedQ = AUDIENCE_AWARE_FAQ.shared.groups[0].entries[0].q;
    const firstDevQ = AUDIENCE_AWARE_FAQ.developer.groups[0].entries[0].q;
    const firstMgrQ = AUDIENCE_AWARE_FAQ.manager.groups[0].entries[0].q;
    expect(ld.mainEntity[0].name).toBe(sharedQ);
    expect(ld.mainEntity[6].name).toBe(firstDevQ);
    expect(ld.mainEntity[18].name).toBe(firstMgrQ);
  });

  it('keeps the offline contract identical between visible FAQ data and JSON-LD', () => {
    const source = AUDIENCE_AWARE_FAQ.developer.groups
      .flatMap((group) => group.entries)
      .find((entry) => entry.id === 'air-gap-network-surface');
    const structured = buildFaqJsonLd().mainEntity.find(
      (entry) => entry.name === source?.q,
    );
    expect(source).toBeDefined();
    expect(structured?.acceptedAnswer.text).toBe(source?.a);
    expect(structured?.acceptedAnswer.text).toContain('Credits scans require MetricGuard API access');
    expect(structured?.acceptedAnswer.text).toContain('not a process-wide network switch');
  });

  it('keeps the upload disclosure identical between visible FAQ data and JSON-LD', () => {
    const source = AUDIENCE_AWARE_FAQ.manager.groups
      .flatMap((group) => group.entries)
      .find((entry) => entry.id === 'source-code-egress');
    const structured = buildFaqJsonLd().mainEntity.find(
      (entry) => entry.name === source?.q,
    );
    expect(source).toBeDefined();
    expect(structured?.acceptedAnswer.text).toBe(source?.a);
    expect(structured?.acceptedAnswer.text).toContain('never uploads your repository automatically');
    expect(structured?.acceptedAnswer.text).toContain('do not remove file paths');
  });
});
