import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import { hasReducedMotionListener, prefersReducedMotion } from 'motion-dom';
import { PodiumHero } from '@/components/dashboard/teams/podium-hero.client';
import type { TeamSummary } from '@/lib/api';

function setReducedMotion(value: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((q: string) => ({
      matches: q.includes('prefers-reduced-motion') && value,
      media: q,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  hasReducedMotionListener.current = false;
  prefersReducedMotion.current = null;
}

// jsdom rAF polyfill timestamps barely advance under fake timers — stub rAF
// with a setTimeout-driven scheduler whose DOMHighResTimeStamp tracks the
// fake clock. Same shape as tests/lib/motion/use-count-up.test.ts.
function stubAnimationFrame() {
  let nextId = 1;
  const handles = new Map<number, ReturnType<typeof setTimeout>>();
  const FRAME_MS = 16;
  let clock = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextId++;
    const handle = setTimeout(() => {
      clock += FRAME_MS;
      handles.delete(id);
      cb(clock);
    }, FRAME_MS);
    handles.set(id, handle);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    const handle = handles.get(id);
    if (handle) {
      clearTimeout(handle);
      handles.delete(id);
    }
  });
}

const teams: TeamSummary[] = [
  { name: 'team-payments', display_name: 'Payments', total_findings: 12, critical_count: 4, high_count: 6, estimated_cost: 5200, top_repository: 'orders-api' },
  { name: 'team-data', display_name: 'Data Platform', total_findings: 8, critical_count: 2, high_count: 3, estimated_cost: 3400, top_repository: 'pipelines' },
  { name: 'team-growth', display_name: 'Growth', total_findings: 5, critical_count: 0, high_count: 2, estimated_cost: 1100, top_repository: 'experiments' },
  { name: 'team-infra', display_name: 'Infra', total_findings: 3, critical_count: 0, high_count: 1, estimated_cost: 700, top_repository: 'k8s-base' },
];

describe('<PodiumHero />', () => {
  // Default: reduced-motion ON so the count-up snaps to target on first
  // render — keeps the existing snapshot/structural assertions (which check
  // the formatted $ value) stable. The inner `count-up roll` sub-describe
  // overrides this to exercise the animation pathway.
  beforeEach(() => {
    setReducedMotion(true);
  });

  it('renders ranks 1, 2, 3 from teams sorted by cost desc', () => {
    render(<PodiumHero teams={teams} />);
    const podium = screen.getByTestId('podium-hero');
    const ranks = within(podium).getAllByTestId(/^podium-rank-\d+$/);
    expect(ranks).toHaveLength(3);
    expect(ranks[0]).toHaveAttribute('data-testid', 'podium-rank-1');
    expect(within(ranks[0]).getByText('Payments')).toBeInTheDocument();
    expect(within(ranks[0]).getByText(/\$5,200/)).toBeInTheDocument();
    expect(within(ranks[1]).getByText('Data Platform')).toBeInTheDocument();
    expect(within(ranks[2]).getByText('Growth')).toBeInTheDocument();
  });

  it('emits the cinematic --mg-danger underline ONLY on rank #1', () => {
    render(<PodiumHero teams={teams} />);
    const sweep1 = screen.queryByTestId('podium-rank-1-sweep');
    const sweep2 = screen.queryByTestId('podium-rank-2-sweep');
    const sweep3 = screen.queryByTestId('podium-rank-3-sweep');
    expect(sweep1).not.toBeNull();
    expect(sweep1!.className).toMatch(/bg-mg-danger/);
    expect(sweep2).toBeNull();
    expect(sweep3).toBeNull();
  });

  it('caption on rank #1 reads "Owns the most waste this period."', () => {
    render(<PodiumHero teams={teams} />);
    expect(screen.getByText('Owns the most waste this period.')).toBeInTheDocument();
  });

  it('renders only as many cards as the teams array provides (fewer than 3 ok)', () => {
    render(<PodiumHero teams={teams.slice(0, 2)} />);
    const ranks = screen.getAllByTestId(/^podium-rank-\d+$/);
    expect(ranks).toHaveLength(2);
  });

  it('renders nothing when teams array is empty', () => {
    const { container } = render(<PodiumHero teams={[]} />);
    expect(container.firstChild).toBeNull();
  });

  describe('count-up roll on $/mo (Plan 4 Phase 2 Task 8.6)', () => {
    beforeEach(() => {
      setReducedMotion(false);
      vi.useFakeTimers();
      stubAnimationFrame();
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });

    it('rank #1 $/mo starts at $0 and rolls up to formatted target', () => {
      render(<PodiumHero teams={teams} />);
      const rank1 = screen.getByTestId('podium-rank-1');

      // Before any rAF tick — display reads $0.
      expect(within(rank1).getByText(/\$0/)).toBeInTheDocument();
      expect(within(rank1).queryByText(/\$5,200/)).toBeNull();

      // After the animation completes — display reads the target.
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(within(rank1).getByText(/\$5,200/)).toBeInTheDocument();
    });

    it('under prefers-reduced-motion the podium $/mo renders the target immediately', () => {
      setReducedMotion(true);
      render(<PodiumHero teams={teams} />);
      const rank1 = screen.getByTestId('podium-rank-1');

      // No animation — first paint already shows the formatted target.
      expect(within(rank1).getByText(/\$5,200/)).toBeInTheDocument();
    });
  });

  describe('PodiumSparkline wiring (Plan 4 Phase 2 Task 8.7)', () => {
    it('renders a sparkline per podium card when trendByOwner is supplied', () => {
      const trendByOwner = {
        'team-payments': [
          { week_start: '2026-05-04', cost: 3000 },
          { week_start: '2026-05-11', cost: 3500 },
          { week_start: '2026-05-18', cost: 4400 },
          { week_start: '2026-05-25', cost: 5200 },
        ],
        'team-data': [
          { week_start: '2026-05-04', cost: 2500 },
          { week_start: '2026-05-25', cost: 3400 },
        ],
        'team-growth': [
          { week_start: '2026-05-25', cost: 1100 },
        ],
      };
      render(<PodiumHero teams={teams} trendByOwner={trendByOwner} />);
      const sparks = screen.getAllByTestId('podium-sparkline');
      // One per rendered podium card (3).
      expect(sparks.length).toBe(3);
    });

    it('omits sparklines when no trendByOwner is supplied (backward compat)', () => {
      render(<PodiumHero teams={teams} />);
      const sparks = screen.queryAllByTestId('podium-sparkline');
      expect(sparks.length).toBe(0);
    });
  });

  it('NEVER imports --mg-danger-glow (cinematic-D boundary, enforced by CI grep)', () => {
    // structural assertion via direct module read — fails fast if a designer
    // sneaks the glow token into this file during a follow-up.
    // The CI grep gate in Plan 1 Inc 1 Task 1.8 enforces this globally;
    // this is the page-level redundancy.
    const fs = require('node:fs') as typeof import('node:fs');
    const path = require('node:path') as typeof import('node:path');
    const src = fs.readFileSync(
      path.resolve(__dirname, '../../../src/components/dashboard/teams/podium-hero.client.tsx'),
      'utf8',
    );
    expect(src).not.toMatch(/--mg-danger-glow|bg-mg-danger-glow|shadow-mg-danger-glow/);
  });
});
