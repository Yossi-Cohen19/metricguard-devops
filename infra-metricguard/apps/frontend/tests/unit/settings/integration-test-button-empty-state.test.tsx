import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { IntegrationTestButton } from '@/components/dashboard/integration-test-button.client';

describe('IntegrationTestButton — empty-state discoverability (Gap 4)', () => {
  it('renders a disabled Send test button when no credentials are configured (spec §8.2(c))', () => {
    render(<IntegrationTestButton provider='slack' enabled={false} hasCredentials={false} />);
    const btn = screen.getByRole('button', { name: /send test/i });
    expect(btn).toBeDisabled();
    // Discoverability hint MUST be present so onboarding admins see the
    // feature exists before they finish configuration.
    expect(btn.getAttribute('title')).toMatch(/configure slack to enable/i);
    expect(btn.getAttribute('aria-describedby')).not.toBeNull();
  });

  it('renders disabled with Jira-specific copy', () => {
    render(<IntegrationTestButton provider='jira' enabled={false} hasCredentials={false} />);
    const btn = screen.getByRole('button', { name: /send test/i });
    expect(btn).toBeDisabled();
    expect(btn.getAttribute('title')).toMatch(/configure jira to enable/i);
  });

  it('renders enabled (no longer returns null) when fully configured', () => {
    render(<IntegrationTestButton provider='slack' enabled={true} hasCredentials={true} />);
    const btn = screen.getByRole('button', { name: /send test/i });
    expect(btn).not.toBeDisabled();
  });

  it('renders disabled when configured but not enabled (toggle off)', () => {
    render(<IntegrationTestButton provider='slack' enabled={false} hasCredentials={true} />);
    const btn = screen.getByRole('button', { name: /send test/i });
    expect(btn).toBeDisabled();
    expect(btn.getAttribute('title')).toMatch(/turn slack on/i);
  });
});
