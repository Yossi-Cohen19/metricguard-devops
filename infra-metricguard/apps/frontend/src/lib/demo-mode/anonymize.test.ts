import { describe, expect, it } from 'vitest';
import { createAnonymizer, type AnonymizableFinding } from './anonymize';

describe('createAnonymizer', () => {
  it('replaces repo names with repo-N preserving stable mapping per-session', () => {
    const anon = createAnonymizer();
    const f1: AnonymizableFinding = {
      repo: 'acme-platform', file: 'pkg/billing/handler.go', line: 142,
      identifier: 'customerEmail', costPerMonth: 4823.50, ruleId: 'MG-GO-067',
    };
    const out1 = anon.scrub(f1);
    const out2 = anon.scrub({ ...f1 });
    expect(out1.repo).toBe('repo-1');
    expect(out2.repo).toBe('repo-1');
    expect(anon.scrub({ ...f1, repo: 'other-repo' }).repo).toBe('repo-2');
  });

  it('replaces top-level directory with service-X but preserves rest of path shape', () => {
    const anon = createAnonymizer();
    const out = anon.scrub({
      repo: 'r', file: 'pkg/billing/handler.go', line: 1,
      identifier: 'x', costPerMonth: 0, ruleId: 'MG-GO-067',
    });
    expect(out.file).toBe('service-a/billing/handler.go');
  });

  it('preserves file extension only on the leaf segment', () => {
    const anon = createAnonymizer();
    const out = anon.scrub({
      repo: 'r', file: 'cmd/server/customer_handler.go', line: 1,
      identifier: 'x', costPerMonth: 0, ruleId: 'MG-GO-067',
    });
    expect(out.file.endsWith('.go')).toBe(true);
    expect(out.file).not.toContain('customer_handler');
  });

  it('replaces identifiers with var_x / fn_y / label_a (camelCase => var_, ALL_CAPS => label_)', () => {
    const anon = createAnonymizer();
    expect(anon.scrubIdentifier('customerEmail')).toMatch(/^var_[a-z]+$/);
    expect(anon.scrubIdentifier('HandleRequest')).toMatch(/^fn_[a-z]+$/);
    expect(anon.scrubIdentifier('USER_LABEL')).toMatch(/^label_[a-z]+$/);
    expect(anon.scrubIdentifier('customerEmail')).toBe(anon.scrubIdentifier('customerEmail'));
  });

  it('preserves dollar amounts AND line numbers verbatim (they are the point)', () => {
    const anon = createAnonymizer();
    const out = anon.scrub({
      repo: 'r', file: 'pkg/x.go', line: 9421,
      identifier: 'x', costPerMonth: 47283.42, ruleId: 'MG-GO-067',
    });
    expect(out.costPerMonth).toBe(47283.42);
    expect(out.line).toBe(9421);
  });

  it('preserves rule IDs verbatim (engine output, not customer data)', () => {
    const anon = createAnonymizer();
    const out = anon.scrub({
      repo: 'r', file: 'x.go', line: 1, identifier: 'x',
      costPerMonth: 0, ruleId: 'MG-GO-SSA-FIELD',
    });
    expect(out.ruleId).toBe('MG-GO-SSA-FIELD');
  });

  it('SENTINEL TEST: no input value ever appears in any scrubbed field (snapshot guard)', () => {
    const anon = createAnonymizer();
    const SENTINEL_REPO = 'ZZZ_SENTINEL_REPO_DO_NOT_LEAK';
    const SENTINEL_FILE = 'ZZZ_SENTINEL_PATH/ZZZ_SENTINEL_FILE.go';
    const SENTINEL_ID = 'ZZZ_SENTINEL_IDENTIFIER';
    const out = anon.scrub({
      repo: SENTINEL_REPO, file: SENTINEL_FILE, line: 1,
      identifier: SENTINEL_ID, costPerMonth: 0, ruleId: 'MG-GO-067',
    });
    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain('ZZZ_SENTINEL');
  });
});
