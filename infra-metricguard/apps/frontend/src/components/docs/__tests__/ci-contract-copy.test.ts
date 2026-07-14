import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CI_RECIPES } from '@/app/(public)/docs/_data/ci-recipes';
import {
  GITHUB_CREDITS_WORKFLOW,
  GITHUB_ENTERPRISE_WORKFLOW,
} from '@/lib/ci/github-workflows';

describe('public CI contract', () => {
  const docs = readFileSync(
    join(process.cwd(), 'src/app/(public)/docs/page.tsx'),
    'utf8',
  );

  it('publishes separate Credits and Enterprise GitHub workflows', () => {
    expect(CI_RECIPES.find((recipe) => recipe.id === 'github-credits')?.snippet)
      .toBe(GITHUB_CREDITS_WORKFLOW);
    expect(CI_RECIPES.find((recipe) => recipe.id === 'github-enterprise')?.snippet)
      .toBe(GITHUB_ENTERPRISE_WORKFLOW);
    expect(GITHUB_CREDITS_WORKFLOW).not.toContain('pr-comment-file:');
    expect(GITHUB_ENTERPRISE_WORKFLOW).toContain('pr-comment-file: metricguard-pr.md');
  });

  it('explains caller ownership, fork safety, and the final gate', () => {
    expect(docs).toContain('your workflow owns checkout, GitHub');
    expect(docs).toContain('The secret-bearing job skips pull requests from forks');
    expect(docs).toContain('apply the scanner result only after output');
    expect(docs).toContain('Do not change it to');
    expect(docs).toContain('pull_request_target');
  });

  it('keeps every release recipe visibly provisional', () => {
    expect(CI_RECIPES.every((recipe) => recipe.provisional)).toBe(true);
    expect(docs).toContain('Release references are pending publication');
    expect(docs).toContain('These provisional recipes contain');
    expect(docs).not.toContain('under five minutes');
  });

  it('documents matching local formats and internal SARIF upload', () => {
    expect(docs).toContain('.sarif</code>');
    expect(docs).toContain('.json</code>');
    expect(docs).toContain('.xml</code>');
    expect(docs).toContain('sends an internal SARIF payload');
  });
});
