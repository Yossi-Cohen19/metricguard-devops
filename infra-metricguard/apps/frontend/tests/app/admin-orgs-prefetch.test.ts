import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ADMIN_ORGS_PAGE = resolve(
  __dirname,
  '../../src/app/(dashboard)/admin/orgs/page.tsx',
);

describe('admin orgs list prefetch behavior', () => {
  const src = readFileSync(ADMIN_ORGS_PAGE, 'utf8');

  it('does not eagerly prefetch per-row org detail RSC payloads from the list', () => {
    expect(src).toMatch(
      /href=\{`\/admin\/orgs\/\$\{encodeURIComponent\(o\.org_id\)\}`\}\s+prefetch=\{false\}/,
    );
  });
});
