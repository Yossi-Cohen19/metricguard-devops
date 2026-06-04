// Plan 4 Phase 3 Inc 5 Task 5.10 (GAP 10) — 22-language scoreboard.
//
// Asserts the Detection Coverage band now contains a 22-row scoreboard
// (language name + rule count + density-scaled bar) sitting alongside the
// existing platform pills (which keep their 36+ vendor coverage chips —
// see platform-coverage-band.test.tsx).
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { PlatformCoverageBand } from '@/components/landing/platform-coverage-band';
import { LANGUAGE_COVERAGE, TOTAL_RULE_COUNT } from '@/lib/marketing/language-coverage';

describe('<PlatformCoverageBand /> language scoreboard (Inc 5 Task 5.10 — GAP 10)', () => {
  it('renders 22 language rows', () => {
    render(<PlatformCoverageBand />);
    const rows = screen.getAllByTestId('coverage-row');
    expect(rows).toHaveLength(22);
  });

  it('each row shows label, rule count, and a density-scaled bar', () => {
    const { container } = render(<PlatformCoverageBand />);
    for (const lang of LANGUAGE_COVERAGE) {
      const row = container.querySelector(`[data-row-id="coverage-row-${lang.id}"]`);
      expect(row).not.toBeNull();
      expect(row?.textContent).toContain(lang.label);
      expect(row?.textContent).toContain(String(lang.ruleCount));
      const bar = row?.querySelector('[data-testid="coverage-bar"]');
      expect(bar).not.toBeNull();
      expect(bar?.className).toMatch(/severity-density-[1-5]/);
    }
  });

  it('total rule count is exposed as the 1,984 marketing anchor', () => {
    expect(TOTAL_RULE_COUNT).toBe(1984);
  });

  it('renders the "22 languages · 1,984 rules" claim', () => {
    const { container } = render(<PlatformCoverageBand />);
    // React splits the text node across formatter interpolation; assert on
    // the joined textContent instead of a single text-node match.
    const text = container.textContent ?? '';
    expect(text).toMatch(/22 languages/i);
    expect(text).toMatch(/1,984 rules/);
  });
});
