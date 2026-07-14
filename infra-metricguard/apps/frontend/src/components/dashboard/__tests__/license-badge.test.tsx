import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { LicenseBadge } from '@/components/dashboard/license-badge';
import {
  displayTierForLicense,
  tierLabel,
  tierLabelForLicenseState,
} from '@/lib/license/tier';

describe('tierLabel', () => {
  it('maps provisioned legacy BASIC -> Credits', () => {
    expect(tierLabel('basic')).toBe('Credits');
  });
  it('maps ENTERPRISE -> Enterprise', () => {
    expect(tierLabel('enterprise')).toBe('Enterprise');
  });
  it('maps CREDITS -> Credits', () => {
    expect(tierLabel('credits')).toBe('Credits');
  });
  it('maps PRO -> Enterprise (legacy alias)', () => {
    expect(tierLabel('pro')).toBe('Enterprise');
  });
  it('falls back to No active license for unknown values', () => {
    expect(tierLabel('free')).toBe('No active license');
    expect(tierLabel(undefined)).toBe('No active license');
    expect(tierLabel('unknown')).toBe('No active license');
  });

  it('emits only approved customer plan labels', () => {
    const labels = ['credits', 'enterprise', 'basic', 'pro', 'free', undefined].map(tierLabel);
    expect(new Set(labels)).toEqual(new Set(['Credits', 'Enterprise', 'No active license']));
    for (const retired of ['Free', 'Basic', 'Pay-as-you-Go', 'PRO']) {
      expect(labels).not.toContain(retired);
    }
  });
});

describe('tierLabelForLicenseState', () => {
  it('normalizes active legacy plans', () => {
    expect(tierLabelForLicenseState('basic', true)).toBe('Credits');
    expect(tierLabelForLicenseState('pro', true)).toBe('Enterprise');
  });

  it('never exposes a raw plan for inactive rows', () => {
    for (const tier of ['basic', 'pro', 'credits', 'enterprise']) {
      expect(tierLabelForLicenseState(tier, false)).toBe('No active license');
    }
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

  it('shows No active license for a missing tier', () => {
    render(<LicenseBadge tier={undefined} />);
    expect(screen.getByText('No active license')).toBeInTheDocument();
  });

  it('shows Credits when tier is legacy basic (regardless of key prefix)', () => {
    render(<LicenseBadge tier="basic" maskedKey="mg_ent*****" />);
    expect(screen.getByText('Credits')).toBeInTheDocument();
  });

  it('shows Credits when tier is credits', () => {
    render(<LicenseBadge tier="credits" maskedKey="mg_credit*****" />);
    expect(screen.getByText('Credits')).toBeInTheDocument();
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

  it('does not promote stored paid metadata without a provisioned license', () => {
    expect(displayTierForLicense('enterprise', false)).toBe('free');
    expect(displayTierForLicense('pro', false)).toBe('free');
    expect(displayTierForLicense('credits', false)).toBe('free');
    expect(displayTierForLicense('basic', false)).toBe('free');
    expect(displayTierForLicense('unknown', false)).toBe('free');
  });

  it('preserves Enterprise for provisioned Enterprise orgs', () => {
    expect(displayTierForLicense('enterprise', true)).toBe('enterprise');
    expect(displayTierForLicense('pro', true)).toBe('pro');
  });
});
