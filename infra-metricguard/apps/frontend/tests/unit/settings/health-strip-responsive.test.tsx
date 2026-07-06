import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { SettingsHealthStrip } from '@/components/dashboard/settings-health-strip';

describe('SettingsHealthStrip — mobile horizontal scroll affordance (Gap 7)', () => {
  it('keeps pills on one row by default with overflow-x-auto + flex-nowrap', () => {
    const { container } = render(
      <SettingsHealthStrip
        licenseProvisioned={true}
        expiresAt={'2026-12-31T00:00:00Z'}
        lastWebhookAt={'2026-05-31T11:00:00Z'}
        showWebhookHealth={true}
        tier='enterprise'
      />
    );
    const nav = container.querySelector('nav[aria-label="Settings health"]');
    expect(nav).not.toBeNull();
    const cls = nav!.getAttribute('class') ?? '';
    expect(cls).toMatch(/overflow-x-auto/);
    expect(cls).toMatch(/flex-nowrap/);
    // Pills should snap-align so scrolling feels deliberate
    expect(cls).toMatch(/snap-x/);
    // Old broken behaviour gone: no flex-wrap at base width
    expect(cls).not.toMatch(/(?:^|\s)flex-wrap(?:\s|$)/);
  });

  it('renders a fade-edge sentinel element signaling scrollability', () => {
    const { container } = render(
      <SettingsHealthStrip
        licenseProvisioned={true}
        expiresAt={'2026-12-31T00:00:00Z'}
        lastWebhookAt={'2026-05-31T11:00:00Z'}
        showWebhookHealth={true}
        tier='enterprise'
      />
    );
    expect(container.querySelector('[data-testid="strip-fade-right"]')).not.toBeNull();
  });
});
