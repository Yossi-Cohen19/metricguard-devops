import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ScanStatusPill } from '../scan-status-pill.client';

// D3 — live-scan status pill. Pulsing dot reuses the existing .mg-scan-pulse
// CSS class (reduced-motion handled by its globals.css media query, so the
// static final state is the dot with animation:none — no JS branch needed).

describe('ScanStatusPill', () => {
  it('renders a default "Live" label', () => {
    render(<ScanStatusPill />);
    expect(screen.getByText(/Live/i)).toBeInTheDocument();
  });

  it('renders a custom label when provided', () => {
    render(<ScanStatusPill label="Live · scanned just now" />);
    expect(screen.getByText('Live · scanned just now')).toBeInTheDocument();
  });

  it('renders a pulsing dot carrying the mg-scan-pulse class', () => {
    const { container } = render(<ScanStatusPill />);
    const dot = container.querySelector('[data-scan-dot]');
    expect(dot).not.toBeNull();
    expect(dot).toHaveClass('mg-scan-pulse');
    expect(dot).toHaveAttribute('aria-hidden', 'true');
  });
});
