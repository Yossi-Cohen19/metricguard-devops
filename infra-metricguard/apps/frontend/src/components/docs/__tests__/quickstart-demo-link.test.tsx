import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Spec §7.4 Quickstart row called for a subtle /demo cross-conversion link
// below the 3-card grid. DocsPage is an async server component over a deep
// import graph (Recharts, IntersectionObserver, lucide-react), so the
// per-plan note allows a source-text assertion fallback when RSC mounting
// is too costly. The presence of a /demo Link with the spec copy is the
// only behavior under test.
describe('Quickstart → /demo cross-conversion link', () => {
  const src = readFileSync(
    join(process.cwd(), 'src/app/(public)/docs/page.tsx'),
    'utf8',
  );

  it('renders a subdued link row pointing at /demo with the spec copy', () => {
    // Link import already present at top of file
    expect(src).toMatch(/from\s+["']next\/link["']/);
    // The spec copy: "Or try it without installing"
    expect(src).toMatch(/Or try it without installing/);
    // href="/demo" inside the Quickstart section
    expect(src).toMatch(/href\s*=\s*['"]\/demo['"]/);
  });
});
