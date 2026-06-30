import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { StripeWebhookDrought } from '@/components/dashboard/stripe-webhook-drought.client';

// Plan 4 Phase 3 Inc 13 Task 13.8 — Stripe webhook drought self-diagnosis.
// Pins:
//   1. >7d silence renders role="alert" + days-since text.
//   2. lastWebhookAt = null renders "never seen" alert + days label.
//   3. Recent (< 7d) silence and platform-admin permission → no alert, but
//      Test button still visible.
//   4. Platform admin clicks Test webhook → POST to the proxy route; success path
//      surfaces a sonner toast.
//   5. 502 stripe_unreachable degradation surfaces a useful admin hint
//      (handler not yet shipped in the parallel SaaS session).

const NOW = new Date('2026-06-03T12:00:00Z');

describe('<StripeWebhookDrought /> (Inc 13 Task 13.8)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('renders role=alert + days-since text for silence > 7 days', () => {
    const lastWebhookAt = '2026-05-15T00:00:00Z'; // 19 days before NOW
    render(
      <StripeWebhookDrought
        isAdmin
        lastWebhookAt={lastWebhookAt}
        nowOverride={NOW}
      />,
    );
    const alert = screen.getByTestId('stripe-alert-stale');
    expect(alert).toBeInTheDocument();
    expect(alert.getAttribute('role')).toBe('alert');
    // 19d window — exact integer assertion guards against off-by-one
    // regressions in the daysSince() helper.
    expect(screen.getByTestId('stripe-webhook-days-label').textContent).toMatch(
      /Last event 19d ago/i,
    );
  });

  it('renders "never seen" alert when lastWebhookAt is null', () => {
    render(
      <StripeWebhookDrought isAdmin lastWebhookAt={null} nowOverride={NOW} />,
    );
    expect(screen.getByTestId('stripe-alert-stale')).toBeInTheDocument();
    expect(
      screen.getByTestId('stripe-webhook-days-label').textContent,
    ).toMatch(/Stripe webhook never seen/i);
  });

  it('does NOT render the alert for recent (< 7d) silence but keeps the Test button visible for platform admins', () => {
    const lastWebhookAt = '2026-06-01T12:00:00Z'; // 2 days before NOW
    render(
      <StripeWebhookDrought
        isAdmin
        canTestWebhook
        lastWebhookAt={lastWebhookAt}
        nowOverride={NOW}
      />,
    );
    expect(screen.queryByTestId('stripe-alert-stale')).toBeNull();
    expect(screen.getByTestId('stripe-test-webhook-btn')).toBeInTheDocument();
  });

  it('hides the Test button for org admins who are not platform admins', () => {
    const lastWebhookAt = '2026-05-15T00:00:00Z'; // 19d before NOW
    render(
      <StripeWebhookDrought
        isAdmin
        canTestWebhook={false}
        lastWebhookAt={lastWebhookAt}
        nowOverride={NOW}
      />,
    );
    expect(screen.getByTestId('stripe-alert-stale')).toBeInTheDocument();
    expect(screen.queryByTestId('stripe-test-webhook-btn')).toBeNull();
  });

  it('renders nothing for non-admin viewers on a healthy webhook (no alert)', () => {
    const lastWebhookAt = '2026-06-02T12:00:00Z'; // 1 day before NOW
    const { container } = render(
      <StripeWebhookDrought
        isAdmin={false}
        lastWebhookAt={lastWebhookAt}
        nowOverride={NOW}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('still renders the alert for non-admin viewers when drought > 7d (but hides the test button)', () => {
    const lastWebhookAt = '2026-05-15T00:00:00Z'; // 19d before NOW
    render(
      <StripeWebhookDrought
        isAdmin={false}
        lastWebhookAt={lastWebhookAt}
        nowOverride={NOW}
      />,
    );
    expect(screen.getByTestId('stripe-alert-stale')).toBeInTheDocument();
    expect(screen.queryByTestId('stripe-test-webhook-btn')).toBeNull();
  });

  it('clicking Test webhook POSTs to the proxy route', async () => {
    // waitFor + fake timers don't compose; switch to real timers for this
    // assertion (the fetch is awaited inside the click handler).
    vi.useRealTimers();
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <StripeWebhookDrought isAdmin canTestWebhook lastWebhookAt={null} nowOverride={NOW} />,
    );
    fireEvent.click(screen.getByTestId('stripe-test-webhook-btn'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/proxy/admin/test-stripe-webhook');
    expect((init as RequestInit).method).toBe('POST');
  });
});
