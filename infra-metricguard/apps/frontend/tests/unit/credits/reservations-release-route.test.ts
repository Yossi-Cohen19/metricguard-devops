import { describe, it, expect, beforeEach, vi } from 'vitest';

// Audit batch rank=52 (R934-followup infra-metricguard audit, MEDIUM).
// Pin ctx.params unwrap + 502 mapping when releaseReservation throws.

const mocks = vi.hoisted(() => ({
  releaseReservation: vi.fn(),
}));

vi.mock('@/lib/credits/api', () => ({
  releaseReservation: mocks.releaseReservation,
  fetchLedger: vi.fn(),
}));

beforeEach(() => {
  mocks.releaseReservation.mockReset();
});

describe('POST /api/credits/reservations/[id]/release', () => {
  it('returns released:true on success and unwraps ctx.params', async () => {
    mocks.releaseReservation.mockResolvedValueOnce({ released: true });
    const { POST } = await import('@/app/api/credits/reservations/[id]/release/route');
    const res = await POST(
      new Request('http://localhost/api/credits/reservations/res_abc/release', { method: 'POST' }),
      { params: Promise.resolve({ id: 'res_abc' }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ released: true });
    expect(mocks.releaseReservation).toHaveBeenCalledWith('res_abc');
  });

  it('returns 502 with released:false when releaseReservation throws', async () => {
    mocks.releaseReservation.mockRejectedValueOnce(new Error('upstream_500'));
    const { POST } = await import('@/app/api/credits/reservations/[id]/release/route');
    const res = await POST(
      new Request('http://localhost/api/credits/reservations/res_x/release', { method: 'POST' }),
      { params: Promise.resolve({ id: 'res_x' }) },
    );
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.released).toBe(false);
    expect(body.error).toBe('upstream_500');
  });
});
