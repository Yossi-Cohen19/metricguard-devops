import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { IntegrationTestButton } from '@/components/dashboard/integration-test-button.client';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ delivered: true }), { status: 200 }))));
});

describe('<IntegrationTestButton />', () => {
  it('renders nothing when enabled=false', () => {
    const { container } = render(<IntegrationTestButton provider="slack" enabled={false} hasCredentials={true} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing when hasCredentials=false', () => {
    const { container } = render(<IntegrationTestButton provider="slack" enabled={true} hasCredentials={false} />);
    expect(container.firstChild).toBeNull();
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
