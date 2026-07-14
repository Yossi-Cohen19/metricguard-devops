import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSnippets } from '../ci-snippets';

describe('dashboard CI snippets', () => {
  const snippets = buildSnippets({ maskedKey: 'mg_credits_••••1234' });

  it('offers complete Credits and Enterprise GitHub workflows', () => {
    const credits = snippets.find((snippet) => snippet.id === 'github-credits');
    const enterprise = snippets.find((snippet) => snippet.id === 'github-enterprise');

    expect(credits?.body).toContain('security-events: write');
    expect(credits?.body).toContain('fetch-depth: 0');
    expect(credits?.body).toContain("steps.metricguard.outcome == 'failure'");
    expect(credits?.body).not.toContain('pr-comment-file:');

    expect(enterprise?.body).toContain('pull-requests: write');
    expect(enterprise?.body).toContain('pr-comment-file: metricguard-pr.md');
    expect(enterprise?.body).toContain('gh pr comment "$PR_NUMBER" --body-file');
  });

  it('keeps every starter blocked on an explicit release placeholder', () => {
    expect(snippets).toHaveLength(4);
    for (const snippet of snippets) {
      expect(snippet.provisional).toBe(true);
      expect(snippet.body).toContain('<PHASE_3_');
    }
  });

  it('uses the accepted secret names and never embeds the real key in workflows', () => {
    const github = snippets.filter((snippet) => snippet.id.startsWith('github'));
    for (const snippet of github) {
      expect(snippet.body).toContain('secrets.MG_LICENSE_KEY');
      expect(snippet.body).not.toContain('mg_credits_••••1234');
    }
    expect(snippets.find((snippet) => snippet.id === 'shell')?.body)
      .toContain('export MG_LICENSE_KEY=mg_credits_••••1234');
  });

  it('shows a visible publication notice and disables provisional copy controls', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/components/dashboard/ci-install-snippets.client.tsx'),
      'utf8',
    );
    expect(source).toContain('Release references are pending publication');
    expect(source).toContain('disabled={!rawKey || s.provisional}');
  });
});
