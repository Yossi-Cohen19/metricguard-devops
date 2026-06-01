import { describe, it, expect } from 'vitest';
import { anonymizeYamlPolicy } from '@/lib/demo-mode/anonymize';

describe('anonymizeYamlPolicy', () => {
  it('replaces GitHub team handles (@org/team) with demo aliases', () => {
    const yaml = `notify:\n  teams:\n    - "@metricguard/payments-team"\n    - "@metricguard/sre"\n`;
    const out = anonymizeYamlPolicy(yaml);
    expect(out).not.toContain('@metricguard/payments-team');
    expect(out).not.toContain('@metricguard/sre');
    expect(out).toMatch(/@org-A\/team-1/);
    expect(out).toMatch(/@org-A\/team-2/);
  });

  it('replaces bare email addresses with redacted@example.com', () => {
    const yaml = `alert:\n  email: oncall@metricguard.io\n`;
    expect(anonymizeYamlPolicy(yaml)).toContain('redacted@example.com');
  });

  it('preserves rule keys + numeric thresholds (governance content stays legible)', () => {
    const yaml = `fail_on:\n  critical: 0\n  high: 5\nmax_cost_per_pr_usd: 100\n`;
    expect(anonymizeYamlPolicy(yaml)).toBe(yaml);
  });

  it('is idempotent — anonymize(anonymize(x)) === anonymize(x)', () => {
    const yaml = `notify:\n  - "@metricguard/payments-team"\n  - "@metricguard/sre"\n`;
    const once = anonymizeYamlPolicy(yaml);
    const twice = anonymizeYamlPolicy(once);
    expect(twice).toBe(once);
  });

  it('is deterministic — same input ALWAYS produces same output (snapshot test contract)', () => {
    const yaml = `notify:\n  - "@metricguard/payments-team"\n`;
    expect(anonymizeYamlPolicy(yaml)).toBe(anonymizeYamlPolicy(yaml));
  });
});
