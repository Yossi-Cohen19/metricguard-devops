import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { LicenseBadge } from '@/components/dashboard/license-badge';
import { displayTierForLicense, tierLabel } from '@/lib/license/tier';

describe('tierLabel', () => {
  it('maps BASIC -> Basic', () => {
    expect(tierLabel('basic')).toBe('Basic');
  });
  it('maps ENTERPRISE -> Enterprise', () => {
    expect(tierLabel('enterprise')).toBe('Enterprise');
  });
  it('maps CREDITS -> Pay-as-you-Go Credits', () => {
    expect(tierLabel('credits')).toBe('Pay-as-you-Go Credits');
  });
  it('maps PRO -> Enterprise (legacy alias)', () => {
    expect(tierLabel('pro')).toBe('Enterprise');
  });
  it('falls back to Free for unknown values', () => {
    expect(tierLabel('free')).toBe('Free');
    expect(tierLabel(undefined)).toBe('Free');
  });
});

describe('<LicenseBadge /> (Plan 4 Phase 1 Task 6.15)', () => {
  it('renders the tier label (not derived from key prefix)', () => {
    render(<LicenseBadge tier="enterprise" maskedKey="mg_basi*****" />);
    expect(screen.getByText('Enterprise')).toBeInTheDocument();
  });

  it('renders the masked key alongside the tier label', () => {
    render(<LicenseBadge tier="enterprise" maskedKey="mg_basi*****" />);
    expect(screen.getByText(/mg_basi\*+/)).toBeInTheDocument();
  });

  it('shows Basic when tier is basic (regardless of key prefix)', () => {
    render(<LicenseBadge tier="basic" maskedKey="mg_ent*****" />);
    expect(screen.getByText('Basic')).toBeInTheDocument();
  });

  it('shows Pay-as-you-Go Credits when tier is credits', () => {
    render(<LicenseBadge tier="credits" maskedKey="mg_credit*****" />);
    expect(screen.getByText('Pay-as-you-Go Credits')).toBeInTheDocument();
  });
});

describe('displayTierForLicense', () => {
  it('maps stale free metadata to credits when a license exists', () => {
    expect(displayTierForLicense('free', true)).toBe('credits');
    expect(displayTierForLicense(undefined, true)).toBe('credits');
  });

  it('keeps the no-license sentinel as free', () => {
    expect(displayTierForLicense('free', false)).toBe('free');
    expect(displayTierForLicense(undefined, false)).toBe('free');
  });

  it('preserves Enterprise for provisioned Enterprise orgs', () => {
    expect(displayTierForLicense('enterprise', true)).toBe('enterprise');
    expect(displayTierForLicense('pro', true)).toBe('pro');
  });
});
