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
      return Promise.resolve(new Response(JSON.stringify({ last_fired_at: '2026-05-31T10:00:00Z', last_reference: 'MG-1247' }), { status: 200 }));
    }
    return Promise.resolve(new Response('{}', { status: 200 }));
  }));
});

describe('<IntegrationsSection /> Spec 2 §8.2(c) wiring', () => {
  it('renders Send-test button on the enabled Slack row only', async () => {
    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <IntegrationsSection isAdmin={true} />
      </SWRConfig>,
    );
    await waitFor(() => expect(screen.getByText(/Slack/i)).toBeInTheDocument());
    expect(await screen.findByRole('button', { name: /Send test/i })).toBeInTheDocument();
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
