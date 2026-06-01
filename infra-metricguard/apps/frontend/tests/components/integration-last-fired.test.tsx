import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { IntegrationLastFired } from '@/components/dashboard/integration-last-fired.client';
import { SWRConfig } from 'swr';

beforeEach(() => {
  // setSystemTime only patches Date (deterministic relativeTime) without mocking
  // setTimeout/queueMicrotask — full useFakeTimers would stall SWR's fetch chain.
  vi.setSystemTime(new Date('2026-05-31T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('<IntegrationLastFired />', () => {
  it('renders nothing when last_fired_at is null', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ last_fired_at: null }), { status: 200 }))));
    const { container } = render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <IntegrationLastFired provider="slack" />
      </SWRConfig>,
    );
    await waitFor(() => expect(container.textContent).not.toMatch(/Last alert/i));
  });

  it('renders relative time + reference when last_fired_at present', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ last_fired_at: '2026-05-31T10:00:00Z', last_reference: 'MG-1247' }), { status: 200 }))));
    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <IntegrationLastFired provider="jira" />
      </SWRConfig>,
    );
    await waitFor(() => expect(screen.getByText(/Last alert/i)).toBeInTheDocument());
    expect(screen.getByText(/MG-1247/)).toBeInTheDocument();
    expect(screen.getByText(/2h ago/i)).toBeInTheDocument();
  });
});
