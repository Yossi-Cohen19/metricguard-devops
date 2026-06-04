import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AutoRefillToggle } from '@/components/credits/auto-refill-toggle.client';

beforeEach(() => {
  global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ enabled: true, threshold_credits: 5, payment_method_last4: '4242' }) }) as never;
});

describe('AutoRefillToggle', () => {
  it('renders a muted teaser (NOT the full toggle) when hasPriorPurchase=false (Plan 4 Inc 10 Task 7)', () => {
    render(
      <AutoRefillToggle initial={{ enabled: false, threshold_credits: 5, payment_method_last4: null }} hasPriorPurchase={false} />
    );
    expect(screen.getByTestId('auto-refill-teaser')).toBeTruthy();
    // No functional Switch in the teaser state — the upsell is messaging-only
    // until the user has at least one prior purchase on file.
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('renders the Switch when hasPriorPurchase=true', () => {
    render(
      <AutoRefillToggle initial={{ enabled: false, threshold_credits: 5, payment_method_last4: '4242' }} hasPriorPurchase />
    );
    expect(screen.getByRole('switch')).toBeTruthy();
  });

  it('clicking the switch PATCHes /api/credits/auto-refill with enabled=true', async () => {
    const user = userEvent.setup();
    render(
      <AutoRefillToggle initial={{ enabled: false, threshold_credits: 5, payment_method_last4: '4242' }} hasPriorPurchase />
    );
    await user.click(screen.getByRole('switch'));
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/credits/auto-refill',
      expect.objectContaining({
        method: 'PATCH',
        body: expect.stringContaining('"enabled":true'),
      }),
    );
  });

  it('shows the masked last4 hint when enabled AND payment_method_last4 present', async () => {
    const user = userEvent.setup();
    render(
      <AutoRefillToggle initial={{ enabled: false, threshold_credits: 5, payment_method_last4: '4242' }} hasPriorPurchase />
    );
    await user.click(screen.getByRole('switch'));
    expect(await screen.findByText(/••••4242/)).toBeTruthy();
  });
});
