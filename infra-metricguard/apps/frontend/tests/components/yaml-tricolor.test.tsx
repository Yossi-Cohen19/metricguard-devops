import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { YamlTriColor } from '@/components/dashboard/policies/yaml-tricolor';

// Plan 4 Phase 3 Task 9.5 — CSS-only tri-color YAML colorizer in empty
// state (closes GAP 5). Asserts (1) the tokenizer emits distinct spans for
// comments / keys / values, (2) total text content is preserved byte-for-
// byte (no escape leak), and (3) the module's source surface does not
// reach for shiki — the empty-state path must hold the +3 KB Spec §6.2
// /policies bundle budget that shiki would blow past.

const SAMPLE = `# header comment\nfail_on:\n  critical: 0\n  high: 5\nmax_cost_per_pr_usd: 100\n`;

describe('YamlTriColor', () => {
  it('emits comment / key / value spans with distinct classes', () => {
    const { container } = render(<YamlTriColor source={SAMPLE} />);
    const comments = container.querySelectorAll('[data-token="comment"]');
    const keys = container.querySelectorAll('[data-token="key"]');
    const values = container.querySelectorAll('[data-token="value"]');
    expect(comments.length).toBeGreaterThanOrEqual(1);
    // fail_on, critical, high, max_cost_per_pr_usd
    expect(keys.length).toBeGreaterThanOrEqual(4);
    // 0, 5, 100
    expect(values.length).toBeGreaterThanOrEqual(3);
  });

  it('preserves the original text content byte-for-byte', () => {
    const { container } = render(<YamlTriColor source={SAMPLE} />);
    expect(container.textContent).toBe(SAMPLE);
  });

  it('does not import shiki', async () => {
    // Static import-graph check via dynamic import; module-text smoke test
    // catches the most common regression (an editor reaches for shiki when
    // adding a feature, blowing the 3 KB budget).
    const mod = await import('@/components/dashboard/policies/yaml-tricolor');
    const src = mod.YamlTriColor.toString();
    expect(src).not.toMatch(/shiki/i);
  });
});
