import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { LicenseKeyManager } from '@/components/dashboard/license-key-manager';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

// Plan 4 Phase 3 Inc 13 Task 13.4 (CRITICAL GAP-2) — pin the visible mask
// format on LicenseKeyManager's main display. The previous prefix-mask
// (mg_basi*****) leaked the literal "basi" body even for Enterprise orgs.
// The new mask is sourced from src/lib/settings/mask-key.ts (maskKey()) and
// renders as "<TierLabel> key · mg_••••<last4>" with U+2022 BULLETs and the
// mg_ prefix preserved.

describe('<LicenseKeyManager /> masked-key format (Inc 13 Task 13.4)', () => {
  const legacyBasicFixtureKey = 'mg_basic_fixturetoken_never_secret_3d4e';
  const creditsFixtureKey = 'mg_credits_fixturetoken_never_secret_wxyz';

  beforeEach(() => {
    // Stub the fetch the client-side tier-check effect issues. We want the
    // server-rendered tier prop to be used (no client override), so resolve
    // with an empty body.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({}) })),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders "Enterprise key · mg_••••3d4e" for an Enterprise org with a legacy mg_basic_ key (the Yossi bug)', () => {
    render(
      <LicenseKeyManager
        isAdmin
        orgId="org_x"
        licenseKey={legacyBasicFixtureKey}
        tier="enterprise"
      />,
    );
    // LicenseKeyManager renders the masked label in both the LicenseBadge
    // pill block and the main raw-key display row — both must use the new
    // format. getAllByText ensures we don't trip on multiple matches.
    const matches = screen.getAllByText('Enterprise key · mg_••••3d4e');
    expect(matches.length).toBeGreaterThan(0);
    // Defensive: the literal "basi" body must NOT appear anywhere on screen.
    const all = document.body.textContent ?? '';
    expect(all).not.toMatch(/basi/i);
    // Defensive: no ASCII asterisks anywhere in the masked-display block.
    expect(all).not.toContain('mg_basi*');
  });

  it('does not let a stale client-side free tier override a paid server tier', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ tier: 'free' }) })),
    );
    render(
      <LicenseKeyManager
        isAdmin
        orgId="org_x"
        licenseKey={legacyBasicFixtureKey}
        tier="enterprise"
      />,
    );

    await waitFor(() => {
      const matches = screen.getAllByText('Enterprise key · mg_••••3d4e');
      expect(matches.length).toBeGreaterThan(0);
      expect(document.body.textContent ?? '').not.toContain('Free key');
    });
  });

  it('uses U+2022 BULLETs, never ASCII asterisks, in the masked-display string', () => {
    render(
      <LicenseKeyManager
        isAdmin
        orgId="org_x"
        licenseKey={creditsFixtureKey}
        tier="credits"
      />,
    );
    const labels = screen.getAllByText(/Credits key · mg_/);
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      expect(label.textContent).toContain('•');
      expect(label.textContent).not.toContain('*');
    }
  });

  it('renders stale free metadata with a provisioned key as Credits, not Free', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ tier: 'free' }) })),
    );
    render(
      <LicenseKeyManager
        isAdmin
        orgId="org_x"
        licenseKey={creditsFixtureKey}
        tier="free"
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Credits key · mg_••••wxyz').length).toBeGreaterThan(0);
      expect(document.body.textContent ?? '').not.toContain('Free key');
    });
  });

  it('swaps the copy control to a success check after copying the hidden key', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const key = creditsFixtureKey;
    render(
      <LicenseKeyManager
        isAdmin
        orgId="org_x"
        licenseKey={key}
        tier="credits"
      />,
    );

    fireEvent.click(screen.getByLabelText('Copy license key to clipboard'));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(key);
      expect(screen.getByLabelText('Copied license key')).toBeInTheDocument();
    });
  });
});
