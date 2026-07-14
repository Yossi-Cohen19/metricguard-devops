import { describe, it, expect } from 'vitest';
import { AUDIENCE_AWARE_FAQ, type FaqEntry, type FaqAudienceBlock } from '@/app/(public)/faq/faq-data';

function allEntries(block: FaqAudienceBlock): FaqEntry[] {
  return block.groups.flatMap((g) => g.entries);
}

describe('AUDIENCE_AWARE_FAQ shape (Spec §6.4 + §6.5 + §6.6)', () => {
  it('exposes shared, developer, manager blocks', () => {
    expect(AUDIENCE_AWARE_FAQ).toHaveProperty('shared');
    expect(AUDIENCE_AWARE_FAQ).toHaveProperty('developer');
    expect(AUDIENCE_AWARE_FAQ).toHaveProperty('manager');
  });

  it('shared block has exactly 6 questions in 1 group (Spec §6.4 + lane 58 CI timing)', () => {
    expect(AUDIENCE_AWARE_FAQ.shared.groups).toHaveLength(1);
    expect(allEntries(AUDIENCE_AWARE_FAQ.shared)).toHaveLength(6);
  });

  it('pins the CI scan-time FAQ entry to the measured caching guidance', () => {
    const entry = allEntries(AUDIENCE_AWARE_FAQ.shared).find((e) => e.id === 'ci-scan-time');
    expect(entry?.q).toBe('How long does a CI scan take?');
    expect(entry?.a).toContain('warm-cache one-file diffs');
    expect(entry?.a).toContain('CI provider cache storage rather than committed to git');
    expect(entry?.a).toContain('/docs#performance');
  });

  it('developer block has exactly 12 questions across 4 sub-groups (Spec §6.5)', () => {
    expect(AUDIENCE_AWARE_FAQ.developer.groups).toHaveLength(4);
    expect(allEntries(AUDIENCE_AWARE_FAQ.developer)).toHaveLength(12);
    const titles = AUDIENCE_AWARE_FAQ.developer.groups.map((g) => g.title);
    expect(titles).toEqual([
      'Coverage & precision',
      'Integration & CI',
      'Suppressions & customization',
      'Air-gap & licensing',
    ]);
  });

  it('describes MG_LICENSE_OFFLINE as an Enterprise control-plane switch, not zero egress', () => {
    const entry = allEntries(AUDIENCE_AWARE_FAQ.developer).find(
      (e) => e.id === 'air-gap-network-surface',
    );
    expect(entry?.a).toContain('Credits cannot scan offline');
    expect(entry?.a).toContain('installed signed license');
    expect(entry?.a).toContain('revoked-JTI updates');
    expect(entry?.a).toContain('dashboard-managed LCFL configuration fetches');
    expect(entry?.a).toContain('does not block explicit uploads');
    expect(entry?.a).toContain('locally configured telemetry providers');
    expect(entry?.a).toContain('firewall, container, or runner');
    expect(entry?.a).not.toContain('zero outbound');
  });

  it('manager block has exactly 12 questions across 4 sub-groups (Spec §6.6)', () => {
    expect(AUDIENCE_AWARE_FAQ.manager.groups).toHaveLength(4);
    expect(allEntries(AUDIENCE_AWARE_FAQ.manager)).toHaveLength(12);
    const titles = AUDIENCE_AWARE_FAQ.manager.groups.map((g) => g.title);
    expect(titles).toEqual([
      'ROI & pricing',
      'Security & compliance',
      'Team rollout & support',
      'Risk & adoption',
    ]);
  });

  it('every entry has a stable kebab-case id (used for JSON-LD + hash anchors)', () => {
    const all = [
      ...allEntries(AUDIENCE_AWARE_FAQ.shared),
      ...allEntries(AUDIENCE_AWARE_FAQ.developer),
      ...allEntries(AUDIENCE_AWARE_FAQ.manager),
    ];
    for (const e of all) {
      expect(e.id).toMatch(/^[a-z0-9][a-z0-9-]+$/);
    }
    const ids = all.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length); // all unique
  });

  it('SEO audit — zero question overlap between dev and manager (Spec §6.2)', () => {
    const devQs = new Set(allEntries(AUDIENCE_AWARE_FAQ.developer).map((e) => e.q));
    const mgrQs = allEntries(AUDIENCE_AWARE_FAQ.manager).map((e) => e.q);
    for (const q of mgrQs) {
      expect(devQs.has(q)).toBe(false);
    }
  });
});
