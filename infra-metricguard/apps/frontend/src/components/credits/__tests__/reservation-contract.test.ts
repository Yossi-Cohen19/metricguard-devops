import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Credits reservation copy', () => {
  const source = readFileSync(
    join(process.cwd(), 'src/components/credits/reservations-drawer.client.tsx'),
    'utf8',
  );

  it('distinguishes automatic expiry from manual release eligibility', () => {
    expect(source).toContain('expires automatically');
    expect(source).toContain('after one hour');
    expect(source).toContain('manual Release becomes available after');
    expect(source).toContain('15 minutes');
    expect(source).not.toContain('auto-released after 15 minutes');
  });
});
