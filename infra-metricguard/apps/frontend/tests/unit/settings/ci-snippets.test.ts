import { describe, it, expect } from 'vitest';
import { buildSnippets } from '@/lib/settings/ci-snippets';

describe('buildSnippets', () => {
  it('returns 3 flavors in fixed order: github, gitlab, shell', () => {
    const out = buildSnippets({ maskedKey: 'mg_ent_••••AB12' });
    expect(out.map((s) => s.id)).toEqual(['github', 'gitlab', 'shell']);
  });

  it('github snippet uses Yossi-Cohen19/MetricGuard@v1 action + secrets ref', () => {
    const [github] = buildSnippets({ maskedKey: 'mg_ent_••••AB12' });
    expect(github.body).toContain('uses: Yossi-Cohen19/MetricGuard@v1');
    expect(github.body).toContain('${{ secrets.METRICGUARD_LICENSE_KEY }}');
  });

  it('gitlab snippet uses image + metricguard CLI', () => {
    const [, gitlab] = buildSnippets({ maskedKey: 'mg_ent_••••AB12' });
    expect(gitlab.body).toContain('image:');
    expect(gitlab.body).toContain('metricguard scan');
    expect(gitlab.body).toContain('$METRICGUARD_LICENSE_KEY');
  });

  it('shell snippet renders the MASKED key not the raw key', () => {
    const [, , shell] = buildSnippets({ maskedKey: 'mg_ent_••••AB12' });
    expect(shell.body).toContain('export METRICGUARD_LICENSE_KEY=mg_ent_••••AB12');
    expect(shell.body).toContain('metricguard scan .');
  });

  it('every snippet has a non-empty title + language hint for syntax highlight', () => {
    const out = buildSnippets({ maskedKey: 'mg_ent_••••AB12' });
    for (const s of out) {
      expect(s.title.length).toBeGreaterThan(0);
      expect(s.language).toMatch(/yaml|bash/);
    }
  });
});
