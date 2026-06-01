import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CIInstallSnippets } from '@/components/dashboard/ci-install-snippets.client';

function installClipboard() {
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    writable: true,
    configurable: true,
  });
  return writeText;
}

describe('<CIInstallSnippets />', () => {
  it('renders 3 tabs labelled GitHub / GitLab / Shell', () => {
    render(<CIInstallSnippets maskedKey="mg_ent_••••AB12" rawKey="mg_ent_realsecret_AB12" />);
    expect(screen.getByRole('tab', { name: /GitHub/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /GitLab/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Shell/i })).toBeInTheDocument();
  });

  it('renders MASKED key in DOM (no raw key leaks to display)', () => {
    const { container } = render(
      <CIInstallSnippets maskedKey="mg_ent_••••AB12" rawKey="mg_ent_realsecret_AB12" />,
    );
    expect(container.textContent).not.toContain('mg_ent_realsecret_AB12');
  });

  it('Copy button writes the RAW key to clipboard (consistent with LicenseKeyManager)', async () => {
    // Radix Tabs swaps the visible tabpanel on real pointer events, so use
    // userEvent (not fireEvent) to switch to the Shell tab. userEvent.setup()
    // installs its own clipboard mock — re-stamp our spy AFTER it so we can
    // observe writes.
    const user = userEvent.setup();
    const writeText = installClipboard();
    render(<CIInstallSnippets maskedKey="mg_ent_••••AB12" rawKey="mg_ent_realsecret_AB12" />);
    await user.click(screen.getByRole('tab', { name: /Shell/i }));
    fireEvent.click(screen.getByRole('button', { name: /Copy Shell.*snippet/i }));
    await new Promise((r) => setTimeout(r, 0));
    const written = writeText.mock.calls[0]?.[0] as string | undefined;
    expect(written).toBeDefined();
    expect(written).toContain('mg_ent_realsecret_AB12');
  });

  it('Copy button is disabled when rawKey is null (viewer)', () => {
    installClipboard();
    render(<CIInstallSnippets maskedKey="mg_ent_••••AB12" rawKey={null} />);
    // Only the active (default github) tabpanel renders a Copy button in
    // Radix Tabs — assert it is disabled, which is the viewer-protection
    // contract.
    expect(screen.getByRole('button', { name: /Copy/i })).toBeDisabled();
  });
});
