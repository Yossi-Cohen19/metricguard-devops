import { describe, it, expect } from 'vitest';
import { SYNTHETIC_HERO_FINDING } from '@/lib/hero/synthetic-finding';

// Synthetic happy-variant X-Ray fixture for explicit demo/preview surfaces.
// The signed-in overview clean branch is tested separately and must not route
// to this fixture when real uploaded scans have zero open findings.
describe('SYNTHETIC_HERO_FINDING demo fixture', () => {
  it('matches HeroFinding shape exactly with the spec-d MG-GO-SSA-004 cortex finding', () => {
    expect(SYNTHETIC_HERO_FINDING.id).toBeTruthy();
    expect(SYNTHETIC_HERO_FINDING.ruleId).toBe('MG-GO-SSA-004');
    expect(SYNTHETIC_HERO_FINDING.file).toMatch(/cortex/);
    expect(SYNTHETIC_HERO_FINDING.file).toContain('pkg/api/handlers.go');
    expect(SYNTHETIC_HERO_FINDING.line).toBe(142);
    expect(SYNTHETIC_HERO_FINDING.language).toBe('go');
    expect(SYNTHETIC_HERO_FINDING.monthlyCost).toBe(4820);
    expect(SYNTHETIC_HERO_FINDING.dangerVar).toBeTruthy();
    expect(SYNTHETIC_HERO_FINDING.ssaTrace).toContain('go_ssa');
    expect(SYNTHETIC_HERO_FINDING.vendor).toBe('Datadog');
    // 47K cardinality per spec — surfaced via the SSA trace string. Don't
    // pin the exact phrasing, just that 47K shows up so a future copy
    // tweak doesn't ripple here.
    expect(SYNTHETIC_HERO_FINDING.ssaTrace).toMatch(/47[\s,]?[Kk]/);
  });

  it('is a deep-frozen object (immutable at runtime)', () => {
    expect(Object.isFrozen(SYNTHETIC_HERO_FINDING)).toBe(true);
  });
});
