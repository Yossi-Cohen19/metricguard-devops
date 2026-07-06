import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SettingsHealthStrip } from '@/components/dashboard/settings-health-strip';

describe('<SettingsHealthStrip />', () => {
  it('renders nothing for healthy free-tier org', () => {
    const { container } = render(
      <SettingsHealthStrip
        licenseProvisioned={true}
        expiresAt={null}
        lastWebhookAt={null}
        showWebhookHealth={false}
        tier="free"
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders 3 pills as anchor links for enterprise platform admins', () => {
    render(
      <SettingsHealthStrip
        licenseProvisioned={true}
        expiresAt="2026-12-31T00:00:00Z"
        lastWebhookAt="2026-05-31T11:00:00Z"
        showWebhookHealth={true}
        tier="enterprise"
      />,
    );
    expect(screen.getAllByRole('link')).toHaveLength(3);
    expect(screen.getByText(/License provisioned/i)).toBeInTheDocument();
    expect(screen.getByText(/Stripe webhook/i)).toBeInTheDocument();
  });

  it('hides webhook health for enterprise non-platform-admin views', () => {
    render(
      <SettingsHealthStrip
        licenseProvisioned={true}
        expiresAt="2026-12-31T00:00:00Z"
        lastWebhookAt={null}
        showWebhookHealth={false}
        tier="enterprise"
      />,
    );
    expect(screen.queryByText(/Stripe webhook/i)).toBeNull();
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });

  it('applies sticky positioning class', () => {
    const { container } = render(
      <SettingsHealthStrip
        licenseProvisioned={true}
        expiresAt="2026-12-31T00:00:00Z"
        lastWebhookAt="2026-05-31T11:00:00Z"
        showWebhookHealth={true}
        tier="enterprise"
      />,
    );
    expect(container.querySelector('nav')!.className).toMatch(/sticky/);
  });
});
