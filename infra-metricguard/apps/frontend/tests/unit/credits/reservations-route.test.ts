import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@/lib/api', () => ({ getOrgLicenseKey: async () => 'mg_credits_fake' }));

beforeEach(() => { process.env.MG_CREDITS_USE_FIXTURES = '1'; });

describe('GET /api/credits/reservations (fixture mode)', () => {
  it('returns the fixture reservations as JSON 200', async () => {
    const { GET } = await import('@/app/api/credits/reservations/route');
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThanOrEqual(2);
    expect(body[0]).toHaveProperty('repo');
  });
});
