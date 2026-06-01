import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TrustStrip } from '@/components/shared/trust-strip';
import { SHARED_TRUST_NUMBERS } from '@/lib/marketing/trust-numbers';

describe('<TrustStrip />', () => {
  it('renders the 6 headline tokens from SHARED_TRUST_NUMBERS', () => {
    render(<TrustStrip />);
    // languages ('22') equals dfaEngines ('22') so use getAllByText to handle both rendered tokens
    expect(screen.getAllByText(SHARED_TRUST_NUMBERS.languages, { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getByText(SHARED_TRUST_NUMBERS.rulesCount, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(SHARED_TRUST_NUMBERS.trapsCount, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(SHARED_TRUST_NUMBERS.ossRepos, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(SHARED_TRUST_NUMBERS.precisionPercent, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(SHARED_TRUST_NUMBERS.fpSuppressionPercent, { exact: false })).toBeInTheDocument();
  });

  it('uses monospaced font class (font-mono) so the proof-strip styling holds', () => {
    const { container } = render(<TrustStrip />);
    const strip = container.querySelector('[data-mg-trust-strip]');
    expect(strip).toBeTruthy();
    expect(strip!.className).toMatch(/font-mono/);
  });

  it('exposes an accessible label for screen readers', () => {
    render(<TrustStrip />);
    expect(screen.getByRole('region', { name: /scanner.*at.*glance|trust.*metrics/i })).toBeInTheDocument();
  });
});
