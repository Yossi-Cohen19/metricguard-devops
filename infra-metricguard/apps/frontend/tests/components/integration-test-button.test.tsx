import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { IntegrationTestButton } from '@/components/dashboard/integration-test-button.client';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ delivered: true }), { status: 200 }))));
});

describe('<IntegrationTestButton />', () => {
  it('renders a disabled discoverability button when enabled=false', () => {
    // 2026-06-09 841db2044 changed this from null output to a disabled
    // empty-state button so admins can discover the Send-test affordance.
    render(<IntegrationTestButton provider="slack" enabled={false} hasCredentials={true} />);
    const button = screen.getByRole('button', { name: /Send test/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', expect.stringMatching(/turn slack on/i));
  });

  it('renders a disabled discoverability button when hasCredentials=false', () => {
    // 2026-06-09 841db2044 keeps the disabled button visible before
    // credentials are configured, with a tooltip explaining the unlock step.
    render(<IntegrationTestButton provider="slack" enabled={true} hasCredentials={false} />);
    const button = screen.getByRole('button', { name: /Send test/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', expect.stringMatching(/configure slack/i));
  });

  it('renders a Send test button when enabled + credentials present', () => {
    render(<IntegrationTestButton provider="slack" enabled={true} hasCredentials={true} />);
    expect(screen.getByRole('button', { name: /Send test/i })).toBeInTheDocument();
  });

  it('POSTs to /api/proxy/integrations/slack/test on click', async () => {
    render(<IntegrationTestButton provider="slack" enabled={true} hasCredentials={true} />);
    fireEvent.click(screen.getByRole('button', { name: /Send test/i }));
    await waitFor(() => {
      const f = global.fetch as ReturnType<typeof vi.fn>;
      expect(f).toHaveBeenCalledWith('/api/proxy/integrations/slack/test', expect.objectContaining({ method: 'POST' }));
    });
  });
});
