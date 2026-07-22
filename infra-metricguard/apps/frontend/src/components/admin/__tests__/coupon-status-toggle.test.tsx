import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';

import { CouponStatusToggle } from '../coupon-status-toggle.client';
import { isSafeCouponCode } from '@/lib/coupon-code';

const refresh = vi.fn();
const toastSuccess = vi.fn();
const toastError = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh, replace: vi.fn(), push: vi.fn() }),
}));
vi.mock('sonner', () => ({
  toast: {
    success: (m: string) => toastSuccess(m),
    error: (m: string) => toastError(m),
  },
}));

// Coupon revocation (BETA_PLAN v2 §2.3 G1). Before this lane the Active/
// Disabled badge was a dead affordance — nothing in the product could write
// `coupons.active`. These tests pin the wire: the operator's confirm must
// actually POST active:false with an audit reason.

describe('<CouponStatusToggle /> — G1 revocation wiring', () => {
  beforeEach(() => {
    refresh.mockClear();
    toastSuccess.mockClear();
    toastError.mockClear();
    vi.stubGlobal('crypto', {
      ...globalThis.crypto,
      randomUUID: () => '11111111-2222-3333-4444-555555555555',
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('posts active:false with the typed reason and a UUID action_id', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ applied: true, code: 'METRICGUARD-BETA', active: false }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(
      <CouponStatusToggle code="METRICGUARD-BETA" active expired={false} />,
    );

    await user.click(screen.getByTestId('coupon-toggle-METRICGUARD-BETA'));
    await user.type(
      screen.getByLabelText(/Reason \(required/),
      'redemption-rate alarm fired',
    );
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/proxy/admin/coupons/METRICGUARD-BETA/set-active');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      action_id: '11111111-2222-3333-4444-555555555555',
      reason: 'redemption-rate alarm fired',
      active: false,
    });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(toastSuccess).toHaveBeenCalledWith(
      expect.stringContaining('disabled'),
    );
  });

  it('posts active:true from a disabled coupon (the re-enable leg)', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ applied: true, code: 'BETA1', active: true }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<CouponStatusToggle code="BETA1" active={false} expired={false} />);

    expect(screen.getByTestId('coupon-toggle-BETA1')).toHaveTextContent('Enable');
    await user.click(screen.getByTestId('coupon-toggle-BETA1'));
    await user.type(screen.getByLabelText(/Reason \(required/), 'abuse resolved');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).active).toBe(true);
  });

  it('cannot confirm without a reason — the audit row is never optional', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<CouponStatusToggle code="BETA1" active expired={false} />);
    await user.click(screen.getByTestId('coupon-toggle-BETA1'));

    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('surfaces the upstream error and does not claim success', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ error: 'coupon not found' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<CouponStatusToggle code="GONE1" active expired={false} />);
    await user.click(screen.getByTestId('coupon-toggle-GONE1'));
    await user.type(screen.getByLabelText(/Reason \(required/), 'probe');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('coupon not found'));
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('renders an expired coupon as a badge with no toggle', () => {
    render(<CouponStatusToggle code="OLD1" active expired />);
    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(screen.queryByTestId('coupon-toggle-OLD1')).toBeNull();
  });

  it('warns that granted credits are not reversed', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const user = userEvent.setup();
    render(<CouponStatusToggle code="BETA1" active expired={false} />);
    await user.click(screen.getByTestId('coupon-toggle-BETA1'));
    expect(screen.getByText(/NOT reversed/)).toBeInTheDocument();
  });
});

describe('isSafeCouponCode — proxy segment guard', () => {
  it('accepts the shapes the API accepts', () => {
    for (const ok of ['METRICGUARD-BETA', 'metricguard_beta', 'ABC', 'A'.repeat(64)]) {
      expect(isSafeCouponCode(ok)).toBe(true);
    }
  });
  it('rejects traversal, nesting, and out-of-bound lengths', () => {
    for (const bad of ['', 'ab', '../admin', 'FOO/stats', 'FOO BAR', 'A'.repeat(65)]) {
      expect(isSafeCouponCode(bad)).toBe(false);
    }
  });
});
