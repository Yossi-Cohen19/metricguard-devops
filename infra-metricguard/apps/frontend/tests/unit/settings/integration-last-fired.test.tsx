import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { IntegrationLastFired } from '@/components/dashboard/integration-last-fired.client';

beforeEach(() => {
  // setSystemTime only patches Date (deterministic relativeTime) without mocking
  // setTimeout/queueMicrotask — full useFakeTimers would stall SWR's fetch chain.
  vi.setSystemTime(new Date('2026-06-03T12:30:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mockFetchOnce(payload: unknown, init: { status?: number; ok?: boolean } = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: init.ok ?? true,
      status: init.status ?? 200,
      json: async () => payload,
    })) as never,
  );
}

describe('IntegrationLastFired (Gap 2 — spec §8.2(c)) — frontend-only DELTA', () => {
  it('renders the heartbeat line with relative time + provider ref for a recent Jira fire', async () => {
    mockFetchOnce({ at: '2026-06-03T10:30:00Z', ref: 'MG-1247' });
    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <IntegrationLastFired provider='jira' />
      </SWRConfig>,
    );
    await waitFor(() => expect(screen.getByTestId('last-fired')).toBeTruthy());
    await waitFor(() => {
      const text = screen.getByTestId('last-fired').textContent ?? '';
      expect(text).toMatch(/last alert/i);
      expect(text).toMatch(/2h ago/i);
      expect(text).toMatch(/MG-1247/);
      expect(text).toMatch(/Jira/i);
    });
  });

  it('renders the empty-state placeholder when never fired (spec interim copy)', async () => {
    mockFetchOnce({ at: null, ref: '' });
    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <IntegrationLastFired provider='slack' />
      </SWRConfig>,
    );
    await waitFor(() => expect(screen.getByTestId('last-fired')).toBeTruthy());
    await waitFor(() =>
      expect(screen.getByTestId('last-fired').textContent ?? '').toMatch(
        /never · enable & send test/i,
      ),
    );
  });

  it('gracefully degrades to empty-state when endpoint returns 404 (backend not yet shipped)', async () => {
    // Backend column + endpoint deferred to the parallel SaaS session; the
    // widget must NOT crash and must show the "Never" empty-state copy.
    mockFetchOnce({}, { status: 404, ok: false });
    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <IntegrationLastFired provider='slack' />
      </SWRConfig>,
    );
    await waitFor(() => expect(screen.getByTestId('last-fired')).toBeTruthy());
    // On 404 the SWR fetcher throws — widget renders the empty-state line.
    await waitFor(() =>
      expect(screen.getByTestId('last-fired').textContent ?? '').toMatch(
        /never · enable & send test/i,
      ),
    );
  });
});
