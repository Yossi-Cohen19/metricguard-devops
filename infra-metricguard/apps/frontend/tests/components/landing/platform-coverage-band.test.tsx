import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {
  COVERAGE_DENSITY,
  LIVE_INTEGRATED,
  PLATFORMS,
  PlatformCoverageBand,
} from '@/components/landing/platform-coverage-band';

const LIVE = [
  'Datadog',
  'Prometheus',
  'AWS CloudWatch',
  'GCP Cloud Monitoring',
  'Azure Monitor',
  'Grafana Mimir',
  'Grafana Tempo',
  'SigNoz',
  'OpenTelemetry',
];

const REMOVED_VENDORS = ['OpenObserve', 'Vector', 'Fluent Bit', 'Lightstep', 'Segment'] as const;

describe('PLATFORMS array', () => {
  it('contains exactly 40 verified platforms restored from the former band', () => {
    expect(PLATFORMS).toHaveLength(40);
  });

  it.each(REMOVED_VENDORS)('does not include non-detected vendor %s', (vendor) => {
    expect(PLATFORMS).not.toContain(vendor);
    expect(COVERAGE_DENSITY).not.toHaveProperty(vendor);
  });
});

describe('<PlatformCoverageBand />', () => {
  it('renders the platform pill cloud and not the removed language scoreboard', () => {
    const { container } = render(<PlatformCoverageBand />);
    expect(screen.getByRole('heading', { name: /from source code to metric sink/i })).toBeInTheDocument();
    expect(container.querySelectorAll('[data-platform-pill]')).toHaveLength(40);
    expect(container.querySelector("[data-testid='coverage-chart']")).toBeNull();
    expect(container.querySelectorAll("[data-testid='coverage-row']")).toHaveLength(0);
  });

  it('tags the 9 live-cardinality providers with a Live API badge', () => {
    render(<PlatformCoverageBand />);
    expect(LIVE_INTEGRATED.size).toBe(9);
    for (const provider of LIVE) {
      const pill = screen.getByText(provider).closest('[data-platform-pill]');
      expect(pill?.querySelector('[data-live-api-badge]')).not.toBeNull();
    }
  });
});
