import { describe, it, expect } from 'vitest';
import { PREVIEW_FIXTURE_FINDING, type PreviewFixtureFinding } from '@/lib/demo-mode/preview-fixture';
import { createAnonymizer, type AnonymizableFinding } from '@/lib/demo-mode/anonymize';

describe('preview-fixture', () => {
  it('exports a single deterministic finding shaped for DemoModePanel', () => {
    expect(PREVIEW_FIXTURE_FINDING.repository).toBe('orders-api');
    expect(PREVIEW_FIXTURE_FINDING.label_name).toBe('user_id');
    expect(PREVIEW_FIXTURE_FINDING.estimated_monthly_cost).toBe(1847);
    expect(PREVIEW_FIXTURE_FINDING.owner).toBe('payments-team');
    expect(PREVIEW_FIXTURE_FINDING.severity).toBe('critical');
    expect(PREVIEW_FIXTURE_FINDING.rule_id).toBe('MG-PY-DFA-004');
  });

  it('typed as PreviewFixtureFinding and frozen (same input → same output)', () => {
    const a: PreviewFixtureFinding = PREVIEW_FIXTURE_FINDING;
    const b: PreviewFixtureFinding = PREVIEW_FIXTURE_FINDING;
    expect(a).toBe(b);
    expect(Object.isFrozen(PREVIEW_FIXTURE_FINDING)).toBe(true);
  });

  it('passes through createAnonymizer().scrub() to produce stable Demo Mode output (smoke test for the pure function)', () => {
    // PreviewFixtureFinding and AnonymizableFinding have different shapes
    // (the fixture uses the SaaS finding schema; AnonymizableFinding is the
    // pure anonymizer's narrow input shape). Map the fixture into the
    // anonymizer's expected shape before scrubbing.
    const input: AnonymizableFinding = {
      repo: PREVIEW_FIXTURE_FINDING.repository,
      file: PREVIEW_FIXTURE_FINDING.file_path,
      line: PREVIEW_FIXTURE_FINDING.start_line,
      identifier: PREVIEW_FIXTURE_FINDING.label_name,
      costPerMonth: PREVIEW_FIXTURE_FINDING.estimated_monthly_cost,
      ruleId: PREVIEW_FIXTURE_FINDING.rule_id,
    };
    const anon = createAnonymizer();
    const out = anon.scrub(input);
    expect(out.repo).not.toBe('orders-api');
    expect(out.repo).toMatch(/^repo-\d+$/);
    expect(out.ruleId).toBe('MG-PY-DFA-004');
    expect(out.costPerMonth).toBe(PREVIEW_FIXTURE_FINDING.estimated_monthly_cost);
    // Determinism: same anonymizer instance, same input → same output.
    const out2 = anon.scrub(input);
    expect(out2).toEqual(out);
  });
});
