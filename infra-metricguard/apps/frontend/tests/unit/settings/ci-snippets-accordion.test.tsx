import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CIInstallSnippets } from '@/components/dashboard/ci-install-snippets.client';

describe('CIInstallSnippets — collapsible accordion (Gap 9 / spec §8.2(b))', () => {
  it('wraps Tabs in a <details> element that is closed by default', () => {
    const { container } = render(<CIInstallSnippets maskedKey='Enterprise key · ****abcd' rawKey={null} />);
    const det = container.querySelector('details');
    expect(det).not.toBeNull();
    expect(det!.hasAttribute('open')).toBe(false);
  });

  it('renders the discoverable summary copy', () => {
    render(<CIInstallSnippets maskedKey='Enterprise key · ****abcd' rawKey={null} />);
    expect(screen.getByText('CI install snippets')).toBeTruthy();
    expect(screen.getByText(/Phase 3 artifact references are still pending/i)).toBeTruthy();
  });
});
