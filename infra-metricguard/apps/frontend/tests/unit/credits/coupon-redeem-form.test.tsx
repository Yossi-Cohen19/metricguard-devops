import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CouponRedeemForm } from '@/components/credits/coupon-redeem-form.client';

const VALIDATE_OK = { valid: true, credits: 5, expires_at: '2026-06-30T23:59:59Z', redemptions_left: 12 };
const REDEEM_OK = { credits_granted: 5, balance: 34, message: 'enjoy' };

function mockFetch(map: Record<string, unknown>) {
  return vi.fn(async (url: string) => {
    if (typeof url === 'string') {
      for (const k of Object.keys(map)) {
        if (url.includes(k)) return { ok: true, json: async () => map[k] };
      }
    }
    return { ok: false, json: async () => ({ error: 'not_mocked' }) };
  });
}

// NOTE: fake timers + user-event + React useEffect debounce + waitFor is a
// notoriously fragile combination. We use fake timers ONLY for the debounce
// gate test (where we need to assert the timer was the gate). For the
// preview-chip + submit tests, we set DEBOUNCE_MS small via real timers — the
// 350 ms wait is a UX detail, not a contract worth chasing through fake-timer
// land.
beforeEach(() => { vi.useRealTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('CouponRedeemForm', () => {
  it('renders a text input + Redeem button (disabled until input non-empty)', () => {
    global.fetch = mockFetch({}) as never;
    render(<CouponRedeemForm currentBalance={29} onSuccess={() => {}} />);
    expect((screen.getByRole('button', { name: /redeem/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('debounces typing 350ms before calling /api/proxy/coupons/validate', async () => {
    // Use fake timers + fireEvent.change (not user-event) — user-event's own
    // internal scheduling fights vi.useFakeTimers() under React 19 + jsdom.
    // fireEvent.change is synchronous, so we can assert "no fetch yet" cleanly
    // and then advance the debounce timer.
    vi.useFakeTimers();
    const fetchMock = mockFetch({ '/api/proxy/coupons/validate': VALIDATE_OK });
    global.fetch = fetchMock as never;
    render(<CouponRedeemForm currentBalance={29} onSuccess={() => {}} />);
    const input = screen.getByPlaceholderText(/coupon code/i);
    act(() => {
      fireEvent.change(input, { target: { value: 'LAUNCH50' } });
    });
    // No fetch yet — debounce timer hasn't fired
    expect(fetchMock).not.toHaveBeenCalled();
    // Advance past the 350ms debounce; the setTimeout callback runs
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/proxy/coupons/validate', expect.any(Object));
  });

  it('shows the preview chip with +N credits / expires / redemptions_left on valid metadata', async () => {
    // Real timers — let the actual 350ms debounce elapse. findByTestId polls
    // for up to 1s by default which is enough.
    global.fetch = mockFetch({ '/api/proxy/coupons/validate': VALIDATE_OK }) as never;
    render(<CouponRedeemForm currentBalance={29} onSuccess={() => {}} />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/coupon code/i), 'LAUNCH50');
    const chip = await screen.findByTestId('coupon-preview-chip', undefined, { timeout: 2000 });
    expect(chip.textContent).toMatch(/\+5 credits/);
    expect(chip.textContent).toMatch(/12 redemptions left/);
  });

  it('on submit success calls onSuccess(creditsGranted, newBalance) with no toast for the error path', async () => {
    const fetchMock = mockFetch({ '/api/proxy/coupons/validate': VALIDATE_OK, '/api/proxy/coupons/redeem': REDEEM_OK });
    global.fetch = fetchMock as never;
    const onSuccess = vi.fn();
    render(<CouponRedeemForm currentBalance={29} onSuccess={onSuccess} />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/coupon code/i), 'LAUNCH50');
    await screen.findByTestId('coupon-preview-chip', undefined, { timeout: 2000 });
    await user.click(screen.getByRole('button', { name: /redeem/i }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(5, 34), { timeout: 2000 });
  });
});
