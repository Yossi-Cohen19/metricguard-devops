import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { VersionDropdown } from '@/components/docs/version-dropdown.client';

describe('VersionDropdown', () => {
  it('renders the current version label', () => {
    render(<VersionDropdown current="v1.0.0" />);
    expect(screen.getByText(/v1\.0\.0/)).toBeInTheDocument();
  });

  it('is disabled until versioned content exists (spec §7.7)', () => {
    render(<VersionDropdown current="v1.0.0" />);
    const trigger = screen.getByRole('button', { name: /v1\.0\.0/i });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute('aria-disabled', 'true');
  });

  it('exposes the Coming-v1.1 message via aria-describedby for SR users', () => {
    render(<VersionDropdown current="v1.0.0" />);
    const trigger = screen.getByRole('button', { name: /v1\.0\.0/i });
    const describedBy = trigger.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const tip = document.getElementById(describedBy!);
    expect(tip?.textContent ?? '').toMatch(/coming v1\.1/i);
  });
});
