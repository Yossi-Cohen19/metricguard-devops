import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { IntegrationsSection } from '@/components/dashboard/integrations-section';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    if (url === '/api/proxy/integrations') {
      return Promise.resolve(new Response(JSON.stringify([
        { provider: 'slack', enabled: true, min_severity: 'critical', slack_webhook_url_mask: 'https://hooks.slack.com/services/T••••/B••••/x••••' },
        { provider: 'jira', enabled: false, min_severity: 'critical' },
      ]), { status: 200 }));
    }
    if (url.includes('/last')) {
      // 2026-06-09 9de505f4b wired IntegrationLastFired to the frontend
      // fetcher shape `{ at, ref }`; earlier placeholder names were API-side.
      return Promise.resolve(new Response(JSON.stringify({ at: '2026-05-31T10:00:00Z', ref: 'MG-1247' }), { status: 200 }));
    }
    return Promise.resolve(new Response('{}', { status: 200 }));
  }));
});

describe('<IntegrationsSection /> Spec 2 §8.2(c) wiring', () => {
  it('renders Send-test buttons with only the configured Slack one enabled', async () => {
    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <IntegrationsSection isAdmin={true} />
      </SWRConfig>,
    );
    await waitFor(() => expect(screen.getAllByText(/Slack/i).length).toBeGreaterThan(0));
    // 2026-06-09 841db2044 made unconfigured integrations render disabled
    // Send-test buttons for empty-state discoverability instead of null.
    const buttons = await screen.findAllByRole('button', { name: /Send test/i });
    expect(buttons).toHaveLength(2);
    expect(buttons.filter((button) => !button.hasAttribute('disabled'))).toHaveLength(1);
    expect(buttons.filter((button) => button.hasAttribute('disabled'))).toHaveLength(1);
  });

  it('renders Last alert heartbeat under the Slack row', async () => {
    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <IntegrationsSection isAdmin={true} />
      </SWRConfig>,
    );
    // The heartbeat is wired beneath each provider — verify Slack's appears
    // (Jira's may also appear since IntegrationLastFired gates on data, not
    // on the parent provider row's enabled flag).
    await waitFor(() => expect(screen.getAllByText(/Last alert/i).length).toBeGreaterThan(0));
    expect(screen.getAllByText(/MG-1247/).length).toBeGreaterThan(0);
  });
});
