import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
  it('renders the Credits, Enterprise, GitLab, and Shell tabs', () => {
    render(<CIInstallSnippets maskedKey="mg_ent_••••AB12" rawKey="mg_ent_realsecret_AB12" />);
    expect(screen.getByRole('tab', { name: 'GitHub Credits' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'GitHub Enterprise' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'GitLab CI' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Shell' })).toBeInTheDocument();
  });

  it('renders MASKED key in DOM (no raw key leaks to display)', () => {
    const { container } = render(
      <CIInstallSnippets maskedKey="mg_ent_••••AB12" rawKey="mg_ent_realsecret_AB12" />,
    );
    expect(container.textContent).not.toContain('mg_ent_realsecret_AB12');
  });

  it('keeps provisional snippets unavailable even for an administrator', async () => {
    const user = userEvent.setup();
    const writeText = installClipboard();
    render(<CIInstallSnippets maskedKey="mg_ent_••••AB12" rawKey="mg_ent_realsecret_AB12" />);
    await user.click(screen.getByRole('tab', { name: 'Shell' }));
    expect(
      screen.getByRole('button', { name: /Shell snippet unavailable until release references/i }),
    ).toBeDisabled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it('Copy button is disabled when rawKey is null (viewer)', () => {
    installClipboard();
    render(<CIInstallSnippets maskedKey="mg_ent_••••AB12" rawKey={null} />);
    expect(
      screen.getByRole('button', { name: /GitHub Credits snippet unavailable until release references/i }),
    ).toBeDisabled();
  });
});
