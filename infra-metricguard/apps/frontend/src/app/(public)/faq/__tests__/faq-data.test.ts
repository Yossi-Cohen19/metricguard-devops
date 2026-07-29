import { describe, it, expect } from 'vitest';
import {
  AUDIENCE_AWARE_FAQ,
  type FaqAudienceEntry,
  type FaqAudienceBlock,
} from '@/app/(public)/faq/faq-data';

// FaqAudienceEntry (not FaqEntry) is the rendered row type: it carries the
// `id` these assertions look entries up by.
function allEntries(block: FaqAudienceBlock): FaqAudienceEntry[] {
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

  // 2026-07-30: this spec pinned the measured warm-cache timings (26.7s Go,
  // 4.2s Java/C#/TS) and the "2-4x slower hosted CI" multiplier. The
  // performance-claim freeze covers every customer surface, so those figures
  // were withheld from the answer; the caching guidance and the deep link
  // remain pinned, and the added negative assertion keeps a second-level
  // timing from creeping back in while the freeze holds.
  it('pins the CI scan-time FAQ entry to caching guidance without frozen timings', () => {
    const entry = allEntries(AUDIENCE_AWARE_FAQ.shared).find((e) => e.id === 'ci-scan-time');
    expect(entry?.q).toBe('How long does a CI scan take?');
    expect(entry?.a).toContain('warm-cache');
    expect(entry?.a).toContain('CI provider cache storage rather than committed to git');
    expect(entry?.a).toContain('/docs#performance');
    expect(entry?.a).not.toMatch(/\d+(\.\d+)?s\b/);
    expect(entry?.a).not.toMatch(/\d+-\d+x/);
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

  it('documents the Action caller contract and explicit final gate', () => {
    const entry = allEntries(AUDIENCE_AWARE_FAQ.developer).find(
      (e) => e.id === 'gha-pr-gate',
    );
    expect(entry?.a).toContain('format, output-file, diff-base, fail-on');
    expect(entry?.a).toContain('with Enterprise, pr-comment-file');
    expect(entry?.a).toContain('explicit final gate');
    expect(entry?.a).toContain('skips secret-bearing scans for forked pull requests');
    expect(entry?.a).not.toContain('--format sarif');
    expect(entry?.a).not.toContain('soft-block');
  });

  it('manager block has exactly 13 questions across 4 sub-groups (Spec §6.6)', () => {
    expect(AUDIENCE_AWARE_FAQ.manager.groups).toHaveLength(4);
    expect(allEntries(AUDIENCE_AWARE_FAQ.manager)).toHaveLength(13);
    const titles = AUDIENCE_AWARE_FAQ.manager.groups.map((g) => g.title);
    expect(titles).toEqual([
      'ROI & pricing',
      'Security & compliance',
      'Team rollout & support',
      'Risk & adoption',
    ]);
  });

  it('gives organization administrators a controlled privacy request path', () => {
    const entry = allEntries(AUDIENCE_AWARE_FAQ.manager).find(
      (e) => e.id === 'hosted-data-privacy-requests',
    );
    expect(entry?.a).toContain('authorized organization administrator');
    expect(entry?.a).toContain('support@metricguard.io');
    expect(entry?.a).toContain('support ticket and audit trail');
    expect(entry?.a).toContain('normally retained for 90 days');
    expect(entry?.a).toContain('backup copies age out');
    expect(entry?.a).not.toMatch(/within \d+/i);
  });

  it('includes executive reports and compliance evidence with Credits', () => {
    const evaluation = allEntries(AUDIENCE_AWARE_FAQ.manager).find(
      (e) => e.id === 'trial-evaluation',
    );
    const evidence = allEntries(AUDIENCE_AWARE_FAQ.manager).find(
      (e) => e.id === 'soc2-iso-evidence',
    );

    expect(evaluation?.a).toContain('Each completed scan includes the same analysis engines');
    expect(evaluation?.a).toContain('an executive report');
    expect(evaluation?.a).toContain('a compliance evidence file');
    expect(evidence?.a).toContain('available with Credits and Enterprise');
    expect(evidence?.a).toContain('not a SOC 2 or ISO 27001 certification');
  });

  it('describes fail-on as a real caller-controlled gate', () => {
    const entry = allEntries(AUDIENCE_AWARE_FAQ.manager).find(
      (e) => e.id === 'false-positive-controls',
    );
    expect(entry?.a).toContain('returns a failing result');
    expect(entry?.a).toContain('preserves SARIF');
    expect(entry?.a).toContain('explicit final step fails the job');
    expect(entry?.a).not.toContain('never hard-blocks');
    expect(entry?.a).not.toContain('soft gate');
  });

  it('uses implemented ownership controls without an unsupported rollout-time promise', () => {
    const entry = allEntries(AUDIENCE_AWARE_FAQ.manager).find(
      (e) => e.id === 'fifty-engineer-rollout',
    );
    expect(entry?.a).toContain('CODEOWNERS');
    expect(entry?.a).toContain('--baseline');
    expect(entry?.a).not.toMatch(/Slack|Jira|webhook/i);
    expect(entry?.a).not.toMatch(/minutes?|hours?/i);
  });

  it('explains the optional upload and the limits of metadata redaction', () => {
    const entry = allEntries(AUDIENCE_AWARE_FAQ.manager).find(
      (e) => e.id === 'source-code-egress',
    );
    expect(entry?.q).toBe('Does MetricGuard upload our source code?');
    expect(entry?.a).toContain('never uploads your repository automatically');
    expect(entry?.a).toContain('file paths, relevant code snippets, evidence');
    expect(entry?.a).toContain('MG_UPLOAD_REDACT_REPO=1');
    expect(entry?.a).toContain('do not remove file paths, code snippets, or evidence');
    expect(entry?.a).toContain('standalone metricguard upload command');
    expect(entry?.a).toContain('License and Credits requests do not include report content');
    expect(entry?.a).not.toContain('Source is analyzed locally and never leaves');
  });

  it('describes LCFL requests without claiming customer credentials are read-only', () => {
    const entry = allEntries(AUDIENCE_AWARE_FAQ.manager).find(
      (e) => e.id === 'live-vendor-pricing',
    );
    expect(entry?.a).toContain('only makes read requests');
    expect(entry?.a).toContain('credentials that can access only the metrics or traces it needs');
    expect(entry?.a).toContain('cannot reduce permissions');
    expect(entry?.a).not.toContain('every integration uses read-only credentials');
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
