import { describe, it, expect } from 'vitest';
import { buildSnippets } from '@/lib/settings/ci-snippets';

describe('buildSnippets', () => {
  it('returns the two GitHub plans plus GitLab and Shell in fixed order', () => {
    const out = buildSnippets({ maskedKey: 'mg_ent_••••AB12' });
    expect(out.map((s) => s.id)).toEqual([
      'github-credits',
      'github-enterprise',
      'gitlab',
      'shell',
    ]);
  });

  it('GitHub snippets stay pinned to the Phase 3 placeholder and current secret name', () => {
    const out = buildSnippets({ maskedKey: 'mg_ent_••••AB12' });
    const github = out.filter((snippet) => snippet.id.startsWith('github-'));
    expect(github).toHaveLength(2);
    for (const snippet of github) {
      expect(snippet.body).toContain('Yossi-Cohen19/MetricGuard@<PHASE_3_RELEASE_TAG_OR_SHA>');
      expect(snippet.body).toContain('${{ secrets.MG_LICENSE_KEY }}');
      expect(snippet.body).toContain('continue-on-error: true');
    }
  });

  it('GitLab snippet uses a Phase 3 image placeholder and the current key name', () => {
    const gitlab = buildSnippets({ maskedKey: 'mg_ent_••••AB12' }).find(
      (snippet) => snippet.id === 'gitlab',
    )!;
    expect(gitlab.body).toContain('image:');
    expect(gitlab.body).toContain('<PHASE_3_IMAGE_REFERENCE>');
    expect(gitlab.body).toContain('metricguard scan');
    expect(gitlab.body).toContain('MG_LICENSE_KEY');
  });

  it('shell snippet renders the MASKED key not the raw key', () => {
    const shell = buildSnippets({ maskedKey: 'mg_ent_••••AB12' }).find(
      (snippet) => snippet.id === 'shell',
    )!;
    expect(shell.body).toContain('export MG_LICENSE_KEY=mg_ent_••••AB12');
    expect(shell.body).toContain('<PHASE_3_PACKAGE_VERSION>');
    expect(shell.body).toContain('metricguard scan .');
  });

  it('every snippet has a non-empty title + language hint for syntax highlight', () => {
    const out = buildSnippets({ maskedKey: 'mg_ent_••••AB12' });
    for (const s of out) {
      expect(s.title.length).toBeGreaterThan(0);
      expect(s.language).toMatch(/yaml|bash/);
      expect(s.provisional).toBe(true);
    }
  });
});
