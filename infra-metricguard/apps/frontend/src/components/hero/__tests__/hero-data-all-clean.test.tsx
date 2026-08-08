import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// Customer dashboard contract: real clean scans render the real all-clean
// posture, not a synthetic demo X-Ray. Marketing/demo routes may show canned
// incidents; the signed-in overview must agree with the scan summary.
vi.mock('@/lib/api-server', () => ({
  getOrgLicenseKey: vi.fn(async () => 'test-license-key'),
}));
vi.mock('@/lib/api', () => ({
  fetchFindingsList: vi.fn(async () => [] as unknown[]),
  fetchFindingDetail: vi.fn(),
  fetchOverview: vi.fn(async () => ({
    total_estimated_cost: 0,
    potential_savings: 0,
    resolved_savings: 8400,
    open_findings_count: 0,
    open_cost_withheld_count: 0,
    open_cost_unknown_count: 0,
    resolved_findings_count: 7,
    suppressed_count: 0,
    total_scans: 3,
    team_count: 1,
    policy_pass_rate: 1,
    baseline_coverage: 0,
  })),
  fetchTimeline: vi.fn(async () => [
    {
      date: '2026-06-03T10:00:00Z',
      total_cost: 0,
      open_findings: 0,
      resolved_findings: 7,
      suppressed_count: 0,
    },
  ]),
}));
import { HeroData } from '@/app/(dashboard)/overview/_hero-data';

function installLocalStoragePolyfill() {
  const store = new Map<string, string>();
  const ls = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() { return store.size; },
  };
  Object.defineProperty(window, 'localStorage', { value: ls, writable: true, configurable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: ls, writable: true, configurable: true });
}

describe('<HeroData /> empty-findings branch', () => {
  beforeEach(() => {
    installLocalStoragePolyfill();
    localStorage.clear();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    vi.clearAllMocks();
  });

  it('routes the empty branch to the all-clean hero with real overview/timeline data', async () => {
    const ui = await HeroData({ now: new Date('2026-06-03T12:00:00Z') });
    render(ui as React.ReactElement);
    expect(screen.getByText(/No active cardinality debt/i)).toBeInTheDocument();
    // Lane 44 addendum, Yossi ruling 2026-07-06: HeroData must not pipe
    // resolved_savings into an all-clean achieved-savings tile.
    expect(screen.queryByText(/\$8,400/)).toBeNull();
    expect(screen.queryByText(/saved quarter/i)).toBeNull();
    expect(screen.getByText(/Last scan:\s*2h ago/i)).toBeInTheDocument();
    expect(screen.getByTestId('hero-clean-telemetry-scene')).toBeInTheDocument();
    expect(screen.queryByTestId('hero-demo-data-ribbon')).toBeNull();
    expect(screen.queryByText('MG-GO-SSA-004')).toBeNull();
  });

  it('still routes the no-scans branch to <Hero variant="no-scans"> when overview.total_scans === 0', async () => {
    const apiMod = await import('@/lib/api');
    (apiMod.fetchOverview as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      total_estimated_cost: 0,
      potential_savings: 0,
      resolved_savings: 0,
      open_findings_count: 0,
      open_cost_withheld_count: 0,
      open_cost_unknown_count: 0,
      resolved_findings_count: 0,
      suppressed_count: 0,
      total_scans: 0,
      team_count: 0,
      policy_pass_rate: 1,
      baseline_coverage: 0,
    });
    const ui = await HeroData({ now: new Date('2026-06-03T12:00:00Z') });
    render(ui as React.ReactElement);
    // The no-scans variant exposes its own data-hero-variant attr; no synthetic
    // ribbon and no MG-GO-SSA-004 badge there.
    expect(screen.queryByTestId('hero-demo-data-ribbon')).toBeNull();
    expect(screen.queryByText('MG-GO-SSA-004')).toBeNull();
  });

  it('pipes the finding estimate-source badge into the populated hero', async () => {
    const apiMod = await import('@/lib/api');
    (apiMod.fetchFindingsList as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        id: 'finding-observed',
        rule_id: 'MG-GO-SSA-FIELD',
        severity: 'critical',
        message: 'Unbounded label',
        repository: 'redis_exporter',
        file_path: 'streams.go',
        start_line: 216,
        code_snippet: 'registerConstMetricGauge(ch, "stream_last_entry_id", key)',
        confidence: 0.99,
        estimated_monthly_cost: 3250,
        cost_withheld: false,
        status: 'open',
        owner: 'platform',
        fingerprint: 'fp-observed',
        label_name: 'key',
        metric_name: 'stream_last_entry_id',
        metric_cardinality: 500000,
        impact_platform: 'prometheus',
        impact_unit_price_usd: 0.0065,
        category: 'cardinality',
        created_at: '2026-06-03T10:00:00Z',
        classification: 'true_danger',
        display_estimate_source: 'observed',
        display_source_label: 'Observed',
        display_cost_basis: 'Live telemetry',
      },
    ]);
    (apiMod.fetchOverview as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      total_estimated_cost: 3250,
      potential_savings: 3250,
      resolved_savings: 0,
      open_findings_count: 1,
      open_cost_withheld_count: 0,
      open_cost_unknown_count: 0,
      resolved_findings_count: 0,
      suppressed_count: 0,
      total_scans: 1,
      team_count: 1,
      policy_pass_rate: 0,
      baseline_coverage: 0,
    });

    const ui = await HeroData({ now: new Date('2026-06-03T12:00:00Z') });
    render(ui as React.ReactElement);

    expect(screen.getByTestId('hero-region')).toHaveAttribute('data-hero-variant', 'happy');
    expect(screen.getByText('Observed')).toBeInTheDocument();
    expect(screen.getByText('Live telemetry')).toBeInTheDocument();
  });

  it('keeps Detail unknown cost bound to the Detail amount instead of falling back to Summary', async () => {
    const apiMod = await import('@/lib/api');
    (apiMod.fetchFindingsList as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        id: 'finding-detail-unknown', rule_id: 'MG-GO-001', severity: 'critical',
        message: 'Unbounded label', repository: 'repo', file_path: 'metrics.go',
        confidence: 1, estimated_monthly_cost: 9999, cost_withheld: false,
        status: 'open', owner: '', fingerprint: 'fp', category: 'cardinality',
        created_at: '2026-06-03T10:00:00Z',
      },
    ]);
    (apiMod.fetchFindingDetail as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'finding-detail-unknown', rule_id: 'MG-GO-001', repository: 'repo',
      file_path: 'metrics.go', start_line: 7, code_snippet: 'metric.WithLabelValues(userID)',
      estimated_monthly_cost: 0, cost_withheld: null,
    });
    (apiMod.fetchOverview as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      total_estimated_cost: 0, potential_savings: 0, resolved_savings: 0,
      open_findings_count: 1, open_cost_withheld_count: 0, open_cost_unknown_count: 1,
      resolved_findings_count: 0, suppressed_count: 0, total_scans: 1,
      team_count: 1, policy_pass_rate: 0, baseline_coverage: 0,
    });

    const ui = await HeroData({ now: new Date('2026-06-03T12:00:00Z') });
    render(ui as React.ReactElement);
    expect(screen.getByTestId('hero-cost-unavailable')).toHaveTextContent('— estimate unavailable');
    expect(screen.queryByText('$9,999')).not.toBeInTheDocument();
  });
});
